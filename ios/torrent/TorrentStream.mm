// The iPhone app's torrent engine: libtorrent fetches one file of a torrent in playing order, and a loopback HTTP
// server hands it to <video> as the pieces arrive. A seek is a Range request: the pieces it needs get deadlines and
// jump the queue. Same design as the Android app's TorrentStream.java (tested on a PC by test-torrent.js).
// Built with libtorrent by ios/torrent/CMakeLists.txt in the iPhone workflow, so libtorrent's settings and defines
// never reach the Xcode project: Swift sees only TorrentStream.h.
#import "TorrentStream.h"

#include <libtorrent/add_torrent_params.hpp>
#include <libtorrent/download_priority.hpp>
#include <libtorrent/magnet_uri.hpp>
#include <libtorrent/session.hpp>
#include <libtorrent/session_params.hpp>
#include <libtorrent/settings_pack.hpp>
#include <libtorrent/torrent_flags.hpp>
#include <libtorrent/torrent_handle.hpp>
#include <libtorrent/torrent_info.hpp>
#include <libtorrent/torrent_status.hpp>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <memory>
#include <mutex>
#include <regex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

using clock_type = std::chrono::steady_clock;

struct Current {
    lt::torrent_handle handle;
    std::shared_ptr<const lt::torrent_info> info;
    lt::file_index_t file{0};
    std::string path;
};

bool isVideo(std::string name) {
    std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return std::tolower(c); });
    for (char const* ext : {".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi"})
        if (name.size() > std::strlen(ext) && name.compare(name.size() - std::strlen(ext), std::string::npos, ext) == 0) return true;
    return false;
}

std::string percentEncode(std::string const& s) {
    std::string out;
    char hex[4];
    for (unsigned char c : s) {
        if (std::isalnum(c) || c == '-' || c == '.' || c == '_' || c == '~') out += char(c);
        else { std::snprintf(hex, sizeof hex, "%%%02X", c); out += hex; }
    }
    return out;
}

bool sendAll(int sock, char const* data, size_t len) {
    while (len > 0) {
        ssize_t n = ::send(sock, data, len, 0);
        if (n <= 0) return false;
        data += n;
        len -= size_t(n);
    }
    return true;
}

void head(int sock, std::string const& status, std::string const& headers) {
    std::string h = "HTTP/1.1 " + status + "\r\n" + headers + "\r\nConnection: close\r\n\r\n";
    sendAll(sock, h.data(), h.size());
}

class Engine {
public:
    explicit Engine(std::string dir) : dir_(std::move(dir)) {}

    std::string stream(std::string const& magnet, int idx) {
        std::lock_guard<std::mutex> lock(starting_);
        if (!session_) {
            std::error_code ec;
            std::filesystem::remove_all(dir_, ec); // what an earlier run left behind
            std::filesystem::create_directories(dir_, ec);
            lt::settings_pack pack;
            pack.set_int(lt::settings_pack::alert_mask, lt::alert_category::error);
            // all trackers at once: one at a time (libtorrent's default) waits out each dead one's timeout
            pack.set_bool(lt::settings_pack::announce_to_all_tiers, true);
            pack.set_bool(lt::settings_pack::announce_to_all_trackers, true);
            session_ = std::make_unique<lt::session>(lt::session_params(pack));
            startServer();
        }
        stop();
        int const mine = ++generation_;
        lt::error_code ec;
        lt::add_torrent_params params = lt::parse_magnet_uri(magnet, ec);
        if (ec) throw std::runtime_error("not a magnet link: " + ec.message());
        params.save_path = dir_;
        params.flags |= lt::torrent_flags::sequential_download | lt::torrent_flags::default_dont_download;
        lt::torrent_handle h = session_->add_torrent(std::move(params));
        auto const until = clock_type::now() + std::chrono::seconds(30); // then the page tries the next torrent
        std::shared_ptr<const lt::torrent_info> info;
        while (!(info = h.torrent_file())) {
            bool const stopped = generation_ != mine;
            if (stopped || clock_type::now() > until) {
                session_->remove_torrent(h, lt::session::delete_files);
                throw std::runtime_error(stopped ? "stopped" : "no peers sent the torrent's details");
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
        }
        lt::file_storage const& fs = info->files();
        if (idx < 0 || idx >= fs.num_files()) idx = largestVideo(fs);
        lt::file_index_t const file(idx);
        h.file_priority(file, lt::default_priority);
        auto c = std::make_shared<Current>();
        c->handle = h;
        c->info = info;
        c->file = file;
        c->path = fs.file_path(file, dir_);
        {
            std::lock_guard<std::mutex> l(current_);
            now_ = c;
        }
        // a new path per stream, so the player never reuses what it cached for the previous one
        return "http://127.0.0.1:" + std::to_string(port_) + "/" + std::to_string(mine) + "/" + percentEncode(std::string(fs.file_name(file)));
    }

    std::string stats() {
        auto c = current();
        if (!c || !c->handle.is_valid()) return "{}";
        try {
            lt::torrent_status const st = c->handle.status();
            std::vector<std::int64_t> have;
            c->handle.file_progress(have, lt::torrent_handle::piece_granularity);
            std::int64_t const size = c->info->files().file_size(c->file);
            int const i = static_cast<int>(c->file);
            double const progress = size > 0 && i < int(have.size()) ? double(have[size_t(i)]) / double(size) : 0;
            return "{\"progress\":" + std::to_string(progress) + ",\"down\":" + std::to_string(st.download_payload_rate)
                + ",\"peers\":" + std::to_string(st.num_peers) + "}";
        } catch (...) { return "{}"; }
    }

    void stop() {
        ++generation_; // a stream still waiting for its details gives up
        std::shared_ptr<Current> c;
        {
            std::lock_guard<std::mutex> l(current_);
            c.swap(now_);
        }
        if (c && session_ && c->handle.is_valid()) session_->remove_torrent(c->handle, lt::session::delete_files);
    }

private:
    std::shared_ptr<Current> current() {
        std::lock_guard<std::mutex> l(current_);
        return now_;
    }

    static int largestVideo(lt::file_storage const& fs) {
        int best = 0;
        for (int i = 0; i < fs.num_files(); ++i) {
            bool const v = isVideo(std::string(fs.file_name(lt::file_index_t(i)))), bv = isVideo(std::string(fs.file_name(lt::file_index_t(best))));
            if ((v && !bv) || (v == bv && fs.file_size(lt::file_index_t(i)) > fs.file_size(lt::file_index_t(best)))) best = i;
        }
        return best;
    }

    void startServer() {
        int const s = ::socket(AF_INET, SOCK_STREAM, 0);
        sockaddr_in a{};
        a.sin_family = AF_INET;
        a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        a.sin_port = 0;
        if (s < 0 || ::bind(s, reinterpret_cast<sockaddr*>(&a), sizeof a) != 0 || ::listen(s, 50) != 0) throw std::runtime_error("no local port for the player");
        socklen_t len = sizeof a;
        ::getsockname(s, reinterpret_cast<sockaddr*>(&a), &len);
        port_ = ntohs(a.sin_port);
        std::thread([this, s] {
            for (;;) {
                int const c = ::accept(s, nullptr, nullptr);
                if (c < 0) continue;
                int one = 1;
                ::setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one); // the player hanging up mustn't kill the app
                std::thread([this, c] {
                    try { serve(c); } catch (...) {} // the torrent went away mid-request
                    ::close(c);
                }).detach();
            }
        }).detach();
    }

    void serve(int sock) {
        std::string req;
        char buf[4096];
        while (req.find("\r\n\r\n") == std::string::npos) {
            ssize_t const n = ::recv(sock, buf, sizeof buf, 0);
            if (n <= 0 || req.size() > 65536) return;
            req.append(buf, size_t(n));
        }
        auto c = current();
        if (!c) return head(sock, "404 Not Found", "Content-Length: 0");
        lt::file_storage const& fs = c->info->files();
        std::int64_t const size = fs.file_size(c->file);
        std::int64_t start = 0, end = size - 1;
        bool ranged = false;
        static std::regex const range("\\r\\n[Rr]ange:[ \\t]*bytes=(\\d*)-(\\d*)");
        std::smatch m;
        if (std::regex_search(req, m, range)) {
            ranged = true;
            std::string const from = m[1], to = m[2];
            if (from.empty()) start = std::max<std::int64_t>(0, size - (to.empty() ? 0 : std::stoll(to))); // bytes=-N: the last N
            else {
                start = std::stoll(from);
                if (!to.empty()) end = std::min<std::int64_t>(std::stoll(to), size - 1);
            }
        }
        if (start >= size || start > end) return head(sock, "416 Range Not Satisfiable", "Content-Range: bytes */" + std::to_string(size) + "\r\nContent-Length: 0");
        std::string name(fs.file_name(c->file));
        std::transform(name.begin(), name.end(), name.begin(), [](unsigned char x) { return std::tolower(x); });
        std::string const type = name.size() > 4 && name.compare(name.size() - 4, 4, ".mov") == 0 ? "video/quicktime"
            : name.size() > 4 && name.compare(name.size() - 4, 4, ".mkv") == 0 ? "video/x-matroska" : "video/mp4";
        head(sock, ranged ? "206 Partial Content" : "200 OK", "Content-Type: " + type + "\r\nAccept-Ranges: bytes\r\nContent-Length: "
            + std::to_string(end - start + 1) + (ranged ? "\r\nContent-Range: bytes " + std::to_string(start) + "-" + std::to_string(end) + "/" + std::to_string(size) : ""));
        if (req.rfind("HEAD", 0) == 0) return;
        std::int64_t const base = fs.file_offset(c->file), plen = c->info->piece_length();
        std::int64_t pos = start;
        int fd = -1;
        std::vector<char> data(64 * 1024);
        bool ok = true;
        while (ok && pos <= end) {
            int const piece = int((base + pos) / plen);
            if (!waitFor(c, piece) || (fd < 0 && (fd = ::open(c->path.c_str(), O_RDONLY)) < 0)) break;
            std::int64_t const chunkEnd = std::min<std::int64_t>(end + 1, (piece + 1) * plen - base);
            while (pos < chunkEnd) {
                ssize_t const n = ::pread(fd, data.data(), size_t(std::min<std::int64_t>(std::int64_t(data.size()), chunkEnd - pos)), pos);
                if (n <= 0 || !sendAll(sock, data.data(), size_t(n))) { ok = false; break; }
                pos += n;
            }
        }
        if (fd >= 0) ::close(fd);
    }

    // the piece and a few after it first, then wait until it's in (two minutes at most)
    bool waitFor(std::shared_ptr<Current> const& c, int piece) {
        lt::piece_index_t const p(piece);
        if (c->handle.have_piece(p)) return true;
        int const pieces = c->info->num_pieces();
        for (int i = 0; i < 6 && piece + i < pieces; ++i) c->handle.set_piece_deadline(lt::piece_index_t(piece + i), 500 + i * 500);
        auto const until = clock_type::now() + std::chrono::minutes(2);
        while (!c->handle.have_piece(p)) {
            if (current() != c || clock_type::now() > until) return false;
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
        return true;
    }

    std::string const dir_;
    std::unique_ptr<lt::session> session_;
    std::mutex starting_, current_;
    std::shared_ptr<Current> now_;
    std::atomic<int> generation_{0};
    int port_ = 0;
};

} // namespace

@implementation TorrentStream {
    std::unique_ptr<Engine> _engine;
}

- (instancetype)initWithDirectory:(NSString *)directory {
    if ((self = [super init])) _engine = std::make_unique<Engine>(directory.UTF8String);
    return self;
}

- (nullable NSString *)stream:(NSString *)magnet file:(int)idx error:(NSError **)error {
    try {
        return @(_engine->stream(magnet.UTF8String, idx).c_str());
    } catch (std::exception const& e) {
        if (error) *error = [NSError errorWithDomain:@"Torrent" code:1 userInfo:@{NSLocalizedDescriptionKey: @(e.what())}];
        return nil;
    }
}

- (NSString *)stats {
    return @(_engine->stats().c_str());
}

- (void)stop {
    try { _engine->stop(); } catch (...) {}
}

@end
