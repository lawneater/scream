// The Android app's torrent engine (android/.../TorrentStream.java) run on this PC's JVM, with libtorrent4j's Windows
// build: fetch a legal torrent (Sintel, Blender Foundation, CC-BY), then read its start, its end and a seek in the
// middle over the engine's HTTP server, as the player does. Needs a JDK and the internet; the jars are cached in %TEMP%.
// node test-torrent.js [magnet]
const { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path')
const V = '2.1.0-39', cache = path.join(os.tmpdir(), 'scream-libtorrent4j-' + V)
const MAGNET = process.argv[2] || 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel' +
  ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce', 'udp://explodie.org:6969/announce',
    'udp://tracker.torrent.eu.org:451/announce', 'wss://tracker.openwebtorrent.com'].map(t => '&tr=' + encodeURIComponent(t)).join('')

const TEST = `
import java.io.*; import java.net.*; import com.personal.scream.TorrentStream;
public class TorrentStreamTest {
  static byte[] get(String url, String range, int want, long[] size) throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setRequestProperty("Range", range);
    c.setReadTimeout(180000);
    if (c.getResponseCode() != want) throw new AssertionError(range + ": HTTP " + c.getResponseCode());
    String cr = c.getHeaderField("Content-Range");
    size[0] = Long.parseLong(cr.substring(cr.indexOf('/') + 1));
    try (InputStream in = c.getInputStream()) { return in.readAllBytes(); }
  }
  public static void main(String[] a) throws Exception {
    TorrentStream t = new TorrentStream(new File(a[1]));
    long t0 = System.currentTimeMillis();
    String url = t.stream(a[0], -1);
    System.out.println("ok - torrent details in " + (System.currentTimeMillis() - t0) / 1000 + " s: " + url);
    long[] size = new long[1];
    byte[] head = get(url, "bytes=0-65535", 206, size);
    if (head.length != 65536) throw new AssertionError("start: " + head.length + " bytes");
    System.out.println("ok - first 64 kB (" + new String(head, 4, 4, "ISO-8859-1") + ") in " + (System.currentTimeMillis() - t0) / 1000 + " s, file " + size[0] / 1048576 + " MB");
    byte[] tail = get(url, "bytes=-1000", 206, size);
    if (tail.length != 1000) throw new AssertionError("end: " + tail.length);
    long mid = size[0] / 2;
    byte[] seek = get(url, "bytes=" + mid + "-" + (mid + 99999), 206, size);
    if (seek.length != 100000) throw new AssertionError("seek: " + seek.length);
    System.out.println("ok - end and a seek to the middle in " + (System.currentTimeMillis() - t0) / 1000 + " s; " + t.stats());
    HttpURLConnection past = (HttpURLConnection) new URL(url).openConnection();
    past.setRequestProperty("Range", "bytes=" + size[0] + "-");
    if (past.getResponseCode() != 416) throw new AssertionError("past the end: HTTP " + past.getResponseCode());
    t.stop();
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    if (c.getResponseCode() != 404) throw new AssertionError("still served after stop");
    File left = new File(a[1], "Sintel");
    for (int i = 0; i < 100 && left.exists(); i++) Thread.sleep(100); // libtorrent deletes in the background
    if (left.exists()) throw new AssertionError("files left after stop");
    System.out.println("ok - stopped: nothing served, its files deleted");
    System.exit(0);
  }
}`

fs.mkdirSync(cache, { recursive: true })
for (const a of ['libtorrent4j', 'libtorrent4j-windows']) {
  const jar = path.join(cache, `${a}.jar`)
  if (!fs.existsSync(jar)) execFileSync('curl', ['-sfLo', jar, `https://repo1.maven.org/maven2/org/libtorrent4j/${a}/${V}/${a}-${V}.jar`])
}
// the native library sits inside the Windows jar; the JVM loads it from a folder
const natives = path.join(cache, 'lib', 'x86_64')
if (!fs.existsSync(path.join(natives, 'libtorrent4j.dll'))) execFileSync('jar', ['xf', 'libtorrent4j-windows.jar', 'lib/x86_64/libtorrent4j.dll'], { cwd: cache })
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-torrent-')), out = path.join(work, 'classes')
fs.writeFileSync(path.join(work, 'TorrentStreamTest.java'), TEST)
const cp = [path.join(cache, 'libtorrent4j.jar'), path.join(cache, 'libtorrent4j-windows.jar')].join(path.delimiter)
execFileSync('javac', ['-d', out, '-cp', cp, path.join(__dirname, 'android/app/src/main/java/com/personal/scream/TorrentStream.java'), path.join(work, 'TorrentStreamTest.java')], { stdio: 'inherit' })
execFileSync('java', ['-Djava.library.path=' + natives, '-cp', [out, cp].join(path.delimiter), 'TorrentStreamTest', MAGNET, path.join(work, 'data')], { stdio: 'inherit', timeout: 600000 })
