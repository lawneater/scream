package com.personal.scream;

import org.libtorrent4j.FileStorage;
import org.libtorrent4j.Priority;
import org.libtorrent4j.SessionHandle;
import org.libtorrent4j.SessionManager;
import org.libtorrent4j.SessionParams;
import org.libtorrent4j.SettingsPack;
import org.libtorrent4j.TorrentFlags;
import org.libtorrent4j.TorrentHandle;
import org.libtorrent4j.TorrentInfo;
import org.libtorrent4j.TorrentStatus;
import org.libtorrent4j.swig.settings_pack;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Torrent streaming for the Android app (Electron's is WebTorrent in main.js): libtorrent fetches one file of a
// torrent in playing order, and a loopback HTTP server hands it to <video> as the pieces arrive. A seek is a Range
// request: the pieces it needs get deadlines and jump the queue. One torrent at a time; the last one is deleted when
// the next starts. Plain Java, no Android classes, so it runs on a desktop JVM too (test-torrent.js).
public final class TorrentStream {
    private static final Pattern RANGE = Pattern.compile("(?i)^range:\\s*bytes=(\\d*)-(\\d*)");
    private static final Pattern VIDEO = Pattern.compile("(?i)\\.(mp4|m4v|mkv|webm|mov|avi)$");
    private final File dir;
    private final SessionManager session = new SessionManager();
    private ServerSocket server;
    private volatile TorrentHandle handle;
    private volatile TorrentInfo info;
    private volatile int fileIdx;

    public TorrentStream(File dir) { this.dir = dir; }

    // file `idx` of the magnet (-1 or out of range: its largest video) as an http://127.0.0.1 URL; waits up to 30 s for
    // the torrent's details from the swarm (the page then tries the next torrent)
    public synchronized String stream(String magnet, int idx) throws Exception {
        if (server == null) {
            deleteTree(dir); // what an earlier run left behind
            dir.mkdirs();
            // all trackers at once: one at a time (libtorrent's default) waits out each dead one's timeout
            session.start(new SessionParams(new SettingsPack()
                .setBoolean(settings_pack.bool_types.announce_to_all_tiers.swigValue(), true)
                .setBoolean(settings_pack.bool_types.announce_to_all_trackers.swigValue(), true)));
            server = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
            Thread t = new Thread(this::accept, "torrent-http");
            t.setDaemon(true);
            t.start();
        }
        stop();
        byte[] data = session.fetchMagnet(magnet, 30, dir);
        if (data == null) throw new IOException("no peers sent the torrent's details");
        TorrentInfo ti = new TorrentInfo(data);
        FileStorage fs = ti.files();
        if (idx < 0 || idx >= fs.numFiles()) idx = largestVideo(fs);
        Priority[] prio = Priority.array(Priority.IGNORE, fs.numFiles());
        prio[idx] = Priority.DEFAULT;
        session.download(ti, dir, null, prio, null, TorrentFlags.SEQUENTIAL_DOWNLOAD);
        info = ti;
        fileIdx = idx;
        handle = session.find(ti.infoHash());
        if (handle == null) throw new IOException("the torrent didn't start");
        // a new path per stream, so the player never reuses what it cached for the previous one
        return "http://127.0.0.1:" + server.getLocalPort() + "/" + System.nanoTime() + "/" + URLEncoder.encode(fs.fileName(idx), "UTF-8").replace("+", "%20");
    }

    // {"progress":0..1 of the file,"down":bytes/s,"peers":n}, or {} when nothing streams
    public String stats() {
        TorrentHandle th = handle;
        if (th == null || !th.isValid()) return "{}";
        TorrentStatus st = th.status();
        long have = th.fileProgress(TorrentHandle.PIECE_GRANULARITY)[fileIdx], size = info.files().fileSize(fileIdx);
        return "{\"progress\":" + (size > 0 ? (double) have / size : 0) + ",\"down\":" + st.downloadPayloadRate() + ",\"peers\":" + st.numPeers() + "}";
    }

    // stop and delete what's streaming (a phone has little room to keep films)
    public synchronized void stop() {
        TorrentHandle th = handle;
        handle = null;
        if (th != null && th.isValid()) session.remove(th, SessionHandle.DELETE_FILES);
    }

    private static int largestVideo(FileStorage fs) {
        int best = 0;
        for (int i = 0; i < fs.numFiles(); i++) {
            boolean v = VIDEO.matcher(fs.fileName(i)).find(), bv = VIDEO.matcher(fs.fileName(best)).find();
            if ((v && !bv) || (v == bv && fs.fileSize(i) > fs.fileSize(best))) best = i;
        }
        return best;
    }

    private void accept() {
        while (true) {
            try {
                Socket s = server.accept();
                Thread t = new Thread(() -> serve(s), "torrent-request");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) { return; }
        }
    }

    private void serve(Socket s) {
        try (Socket sock = s) {
            BufferedReader in = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.ISO_8859_1));
            String request = in.readLine();
            if (request == null) return;
            String from = null, to = null;
            for (String h; (h = in.readLine()) != null && !h.isEmpty(); ) {
                Matcher m = RANGE.matcher(h);
                if (m.find()) { from = m.group(1); to = m.group(2); }
            }
            OutputStream out = sock.getOutputStream();
            TorrentHandle th = handle;
            TorrentInfo ti = info;
            int idx = fileIdx;
            if (th == null) { head(out, "404 Not Found", "Content-Length: 0"); return; }
            FileStorage fs = ti.files();
            long size = fs.fileSize(idx), start, end;
            if (from == null) { start = 0; end = size - 1; }
            else if (from.isEmpty()) { start = Math.max(0, size - Long.parseLong(to)); end = size - 1; } // bytes=-N: the last N
            else { start = Long.parseLong(from); end = to.isEmpty() ? size - 1 : Math.min(Long.parseLong(to), size - 1); }
            if (start >= size || start > end) { head(out, "416 Range Not Satisfiable", "Content-Range: bytes */" + size + "\r\nContent-Length: 0"); return; }
            String name = fs.fileName(idx).toLowerCase();
            String type = name.endsWith(".mkv") ? "video/x-matroska" : name.endsWith(".webm") ? "video/webm" : "video/mp4";
            head(out, from == null ? "200 OK" : "206 Partial Content", "Content-Type: " + type + "\r\nAccept-Ranges: bytes\r\nContent-Length: " + (end - start + 1)
                + (from == null ? "" : "\r\nContent-Range: bytes " + start + "-" + end + "/" + size) + "\r\nAccess-Control-Allow-Origin: *");
            if (request.startsWith("HEAD")) return;
            long base = fs.fileOffset(idx), plen = ti.pieceLength(), pos = start;
            byte[] buf = new byte[64 * 1024];
            RandomAccessFile file = null;
            try {
                while (pos <= end) {
                    int piece = (int) ((base + pos) / plen);
                    waitFor(th, piece, ti.numPieces());
                    if (file == null) file = new RandomAccessFile(new File(dir, fs.filePath(idx)), "r");
                    long chunkEnd = Math.min(end + 1, (piece + 1) * plen - base);
                    file.seek(pos);
                    while (pos < chunkEnd) {
                        int n = file.read(buf, 0, (int) Math.min(buf.length, chunkEnd - pos));
                        if (n < 0) throw new IOException("short file");
                        out.write(buf, 0, n);
                        pos += n;
                    }
                }
            } finally { if (file != null) file.close(); }
        } catch (Exception ignored) {} // the player hung up (a seek, or the next episode): normal
    }

    // the piece `piece` and a few after it first, then wait until it's in (two minutes at most)
    private void waitFor(TorrentHandle th, int piece, int pieces) throws Exception {
        if (th.havePiece(piece)) return;
        for (int i = 0; i < 6 && piece + i < pieces; i++) th.setPieceDeadline(piece + i, 500 + i * 500);
        long until = System.currentTimeMillis() + 120000;
        while (!th.havePiece(piece)) {
            if (handle != th) throw new IOException("stopped");
            if (System.currentTimeMillis() > until) throw new IOException("timed out");
            Thread.sleep(100);
        }
    }

    private static void head(OutputStream out, String status, String headers) throws IOException {
        out.write(("HTTP/1.1 " + status + "\r\n" + headers + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }
}
