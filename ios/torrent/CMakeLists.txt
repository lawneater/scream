# The iPhone app's torrent engine: libtorrent (LIBTORRENT_DIR, a checkout) and TorrentStream.mm as two static
# libraries for iOS arm64. The iPhone workflow builds this before Xcode and links both into the app.
# libtorrent options come in on the command line: no encryption (no OpenSSL), no deprecated API, static.
cmake_minimum_required(VERSION 3.20)
project(screamtorrent LANGUAGES C CXX OBJCXX)
set(CMAKE_CXX_STANDARD 17)
add_subdirectory(${LIBTORRENT_DIR} libtorrent EXCLUDE_FROM_ALL)
add_library(screamtorrent STATIC TorrentStream.mm)
target_link_libraries(screamtorrent PRIVATE torrent-rasterbar)
target_compile_options(screamtorrent PRIVATE -fobjc-arc)
