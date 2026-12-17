#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Torrent streaming for the iPhone app (TorrentStream.mm, libtorrent): the same engine as the Android app's
// TorrentStream.java. One torrent at a time; the last one is stopped and deleted when the next starts.
@interface TorrentStream : NSObject
- (instancetype)initWithDirectory:(NSString *)directory;
// file `idx` of the magnet (-1 or out of range: its largest video) as an http://127.0.0.1 URL; blocks until the
// torrent's details arrive from the swarm (30 s at most)
- (nullable NSString *)stream:(NSString *)magnet file:(int)idx error:(NSError **)error;
// {"progress":0..1 of the file,"down":bytes/s,"peers":n}, or {} when nothing streams
- (NSString *)stats;
// stop and delete what's streaming
- (void)stop;
@end

NS_ASSUME_NONNULL_END
