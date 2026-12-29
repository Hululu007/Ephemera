#import "Core.h"
#import "Files.h"
#import "MainView.h"
#import "Pages.h"
#import "Py.h"
#import <CFNetwork/CFNetwork.h>
#import <Network/Network.h>
#import <NodeMobile/NodeMobile.h>
#import <sys/socket.h>
#import <unistd.h>

static int sock = -1;
static dispatch_queue_t writing;
static NSMutableDictionary<NSNumber *, void (^)(id)> *waiting;
static NSInteger seq;
static NSURL *url;
static NSString *token;
static __weak MainView *view;
static BOOL alive;

static NSURL *dir(NSSearchPathDirectory which, NSString *sub) {
    NSURL *u = [NSFileManager.defaultManager URLsForDirectory:which inDomains:NSUserDomainMask].firstObject;
    if (sub) u = [u URLByAppendingPathComponent:sub isDirectory:YES];
    [NSFileManager.defaultManager createDirectoryAtURL:u withIntermediateDirectories:YES attributes:nil error:nil];
    return u;
}

@implementation Core

+ (BOOL)testing { return getenv("EPHEMERA_TEST") != NULL; }

+ (void)trace:(NSString *)text { if (self.testing) printf("[%s] %s\n", NSDate.date.description.UTF8String, text.UTF8String); }
+ (MainView *)view { return view; }
+ (void)setView:(MainView *)v { view = v; }
+ (NSURL *)url { return url; }
+ (NSString *)token { return token; }
+ (BOOL)busy { return alive; }

// ---------- 起主程序 ----------
+ (void)start {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        waiting = [NSMutableDictionary dictionary];
        writing = dispatch_queue_create("core.write", DISPATCH_QUEUE_SERIAL);
        // 两边在同一个进程里，用一对直接相连的管道通话；不经过网络，切到后台也不会断
        int pair[2];
        if (socketpair(AF_UNIX, SOCK_STREAM, 0, pair) != 0) { [self fail:@"和主程序的连接没有建起来"]; return; }
        int on = 1;
        for (int i = 0; i < 2; i++) setsockopt(pair[i], SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
        signal(SIGPIPE, SIG_IGN);
        sock = pair[0];
        NSThread *reader = [[NSThread alloc] initWithBlock:^{ [self read]; }];
        reader.name = @"core.read";
        [reader start];

        NSString *root = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"app"];
        NSURL *data = dir(NSApplicationSupportDirectory, @"data");
        [data setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil]; // 片库和海报缓存很大，不占 iCloud 备份
        NSDictionary *boot = @{@"os": @"ios", @"fd": @(pair[1]), @"token": NSUUID.UUID.UUIDString, @"root": root, @"data": data.path, @"downloads": dir(NSDocumentDirectory, nil).path, @"dark": @([self systemDark])};
        NSString *json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:boot options:0 error:nil] encoding:NSUTF8StringEncoding];
        setenv("EPHEMERA_MOBILE", json.UTF8String, 1);
        setenv("HOME", NSHomeDirectory().UTF8String, 1);
        setenv("TMPDIR", NSTemporaryDirectory().UTF8String, 1);
        // 主程序打印的东西存一份，出问题时好查；每次打开重新记
        NSString *log = [dir(NSCachesDirectory, nil) URLByAppendingPathComponent:@"node.log"].path;
        freopen(log.UTF8String, "w", stdout);
        dup2(fileno(stdout), fileno(stderr));
        setvbuf(stdout, NULL, _IOLBF, 0);

        NSThread *node = [[NSThread alloc] initWithBlock:^{
            // Node 要求这几个参数在内存里是连着的一块
            NSArray<NSString *> *args = @[@"node", @"--experimental-vm-modules", @"--no-warnings", [root stringByAppendingPathComponent:@"mobile/boot.js"]];
            size_t size = 0;
            for (NSString *a in args) size += strlen(a.UTF8String) + 1;
            char *mem = calloc(size, 1);
            char *argv[8] = {0};
            char *at = mem;
            for (NSUInteger i = 0; i < args.count; i++) {
                strcpy(at, args[i].UTF8String);
                argv[i] = at;
                at += strlen(at) + 1;
            }
            int code = node_start((int)args.count, argv);
            dispatch_async(dispatch_get_main_queue(), ^{ [self fail:[NSString stringWithFormat:@"主程序退出了（%d）", code]]; });
        }];
        node.name = @"node";
        node.stackSize = 8 << 20;
        node.qualityOfService = NSQualityOfServiceUserInitiated;
        [node start];
    });
}

+ (void)fail:(NSString *)text {
    dispatch_async(dispatch_get_main_queue(), ^{ [view showFatal:text]; });
}

// ---------- 通话：一行一条 JSON ----------
+ (void)write:(NSDictionary *)o {
    NSError *e = nil;
    NSMutableData *d = [[NSJSONSerialization dataWithJSONObject:o options:0 error:&e] mutableCopy];
    if (!d) return;
    [d appendBytes:"\n" length:1];
    dispatch_async(writing, ^{
        const char *p = d.bytes;
        size_t left = d.length;
        while (left > 0) {
            ssize_t n = write(sock, p, left);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return;
            p += n;
            left -= (size_t)n;
        }
    });
}

+ (void)read {
    NSMutableData *buf = [NSMutableData data];
    char chunk[65536];
    for (;;) {
        ssize_t n = read(sock, chunk, sizeof chunk);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return;
        @autoreleasepool {
            [buf appendBytes:chunk length:(NSUInteger)n];
            NSUInteger from = 0;
            for (;;) {
                const char *p = buf.bytes;
                const char *end = memchr(p + from, '\n', buf.length - from);
                if (!end) break;
                NSUInteger len = (NSUInteger)(end - p) - from;
                NSDictionary *m = [NSJSONSerialization JSONObjectWithData:[buf subdataWithRange:NSMakeRange(from, len)] options:0 error:nil];
                from += len + 1;
                if ([m isKindOfClass:NSDictionary.class]) dispatch_async(dispatch_get_main_queue(), ^{ [self take:m]; });
            }
            if (from) [buf replaceBytesInRange:NSMakeRange(0, from) withBytes:NULL length:0];
        }
    }
}

+ (void)take:(NSDictionary *)m {
    if (m[@"re"]) {
        void (^done)(id) = waiting[m[@"re"]];
        [waiting removeObjectForKey:m[@"re"]];
        if (done) done(m[@"r"] == NSNull.null ? nil : m[@"r"]);
        return;
    }
    NSString *name = m[@"m"];
    if (![name isKindOfClass:NSString.class]) return; // 第一行是口令，管道本来就只通到自己
    NSDictionary *p = [m[@"p"] isKindOfClass:NSDictionary.class] ? m[@"p"] : @{};
    id ident = m[@"id"];
    [self handle:name with:p done:^(id result, NSString *error) {
        if (!ident) return;
        [self write:error ? @{@"re": ident, @"e": error} : @{@"re": ident, @"r": result ?: NSNull.null}];
    }];
}

+ (void)notify:(NSString *)name with:(NSDictionary *)params { [self write:@{@"m": name, @"p": params ?: @{}}]; }

+ (void)ask:(NSString *)name with:(NSDictionary *)params timeout:(NSTimeInterval)seconds done:(void (^)(id))done {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSNumber *n = @(++seq);
        waiting[n] = done;
        [self write:@{@"id": n, @"m": name, @"p": params}];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            void (^late)(id) = waiting[n];
            [waiting removeObjectForKey:n];
            if (late) late(nil);
        });
    });
}

// ---------- 主程序让系统这一侧做的事（都在主线程） ----------
+ (void)handle:(NSString *)name with:(NSDictionary *)p done:(Done)done {
    if ([name isEqual:@"ready"]) {
        url = [NSURL URLWithString:p[@"url"]];
        token = p[@"token"];
        if (self.testing) [[NSJSONSerialization dataWithJSONObject:p options:0 error:nil] writeToFile:[NSTemporaryDirectory() stringByAppendingPathComponent:@"ui.json"] atomically:YES];
        [view load];
        done(nil, nil);
    } else if ([name isEqual:@"ui.reload"]) {
        [view load];
        done(nil, nil);
    } else if ([name isEqual:@"quit"] || [name isEqual:@"restart"]) {
        // 苹果不让程序自己重新打开：退到桌面再结束，下次点开就是新的
        done(nil, nil);
        [UIApplication.sharedApplication performSelector:@selector(suspend)];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 700 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ _exit(0); });
    } else if ([name isEqual:@"alert"]) {
        [self fail:[NSString stringWithFormat:@"%@\n%@", p[@"title"] ?: @"", p[@"text"] ?: @""]];
        done(nil, nil);
    } else if ([name isEqual:@"bars"]) {
        view.lightBars = [p[@"light"] boolValue];
        done(nil, nil);
    } else if ([name isEqual:@"theme"]) {
        [NSUserDefaults.standardUserDefaults setObject:p[@"mode"] ?: @"system" forKey:@"theme"];
        [view paint];
        done(nil, nil);
    } else if ([name isEqual:@"copy"]) {
        UIPasteboard.generalPasteboard.string = p[@"text"] ?: @"";
        done(@YES, nil);
    } else if ([name isEqual:@"open"]) {
        NSURL *u = [NSURL URLWithString:p[@"url"] ?: @""];
        if (u) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
        done(@YES, nil);
    } else if ([name isEqual:@"open.video"]) {
        [Files play:p[@"src"] ?: @"" title:p[@"title"] done:done];
    } else if ([name isEqual:@"open.file"]) {
        [Files show:p[@"file"]];
        done(@YES, nil);
    } else if ([name isEqual:@"pick"]) {
        [Files pickFolder:[p[@"dir"] boolValue] many:[p[@"many"] boolValue] done:done];
    } else if ([name isEqual:@"storage"]) {
        done(@YES, nil);
    } else if ([name isEqual:@"alive"]) {
        alive = [p[@"on"] boolValue];
        UIApplication.sharedApplication.idleTimerDisabled = alive; // 下载、联动、投屏时屏幕不自动熄灭：熄了系统就把程序停下来了
        done(nil, nil);
    } else if ([name isEqual:@"network"]) {
        done(nil, nil); // Node 自己列得出网卡
    } else if ([name isEqual:@"proxyFor"]) {
        done([self proxyFor:p[@"url"]], nil);
    } else if ([name isEqual:@"proxy"]) {
        [Pages setProxy:p];
        done(nil, nil);
    } else if ([name isEqual:@"cookie"]) {
        [Pages setCookie:p done:done];
    } else if ([name isEqual:@"cache.clear"]) {
        NSSet *types = [NSSet setWithArray:@[WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]];
        [WKWebsiteDataStore.defaultDataStore removeDataOfTypes:types modifiedSince:NSDate.distantPast completionHandler:^{ done(nil, nil); }];
    } else if ([name isEqual:@"cache.size"]) {
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            unsigned long long n = 0;
            NSURL *at = [dir(NSCachesDirectory, nil) URLByAppendingPathComponent:@"WebKit"];
            for (NSURL *f in [NSFileManager.defaultManager enumeratorAtURL:at includingPropertiesForKeys:@[NSURLFileSizeKey] options:0 errorHandler:nil]) {
                NSNumber *s = nil;
                if ([f getResourceValue:&s forKey:NSURLFileSizeKey error:nil]) n += s.unsignedLongLongValue;
            }
            dispatch_async(dispatch_get_main_queue(), ^{ done(@(n), nil); });
        });
    } else if ([name isEqual:@"page.open"]) {
        [Pages open:p];
        done(nil, nil);
    } else if ([name isEqual:@"page.eval"]) {
        [Pages eval:p done:done];
    } else if ([name isEqual:@"page.close"]) {
        [Pages close:p[@"id"]];
        done(nil, nil);
    } else if ([name isEqual:@"py.start"]) {
        [Py start:p done:done];
    } else if ([name isEqual:@"py.stop"]) {
        [Py stop:p[@"id"]];
        done(nil, nil);
    } else if ([name isEqual:@"ui.eval"] && self.testing) {
        [view.web evaluateJavaScript:p[@"code"] completionHandler:^(id r, NSError *e) {
            if (e) done(nil, e.userInfo[@"WKJavaScriptExceptionMessage"] ?: e.localizedDescription);
            else done(r ?: NSNull.null, nil);
        }];
    } else {
        done(nil, [@"系统这一侧没有这个功能：" stringByAppendingString:name]);
    }
}

/// 系统设置里的代理，写法和桌面版一样：DIRECT、PROXY 主机:端口、SOCKS5 主机:端口
+ (NSString *)proxyFor:(NSString *)address {
    NSURL *u = [NSURL URLWithString:address ?: @""];
    if (!u) return @"DIRECT";
    NSDictionary *settings = CFBridgingRelease(CFNetworkCopySystemProxySettings());
    if (!settings) return @"DIRECT";
    NSArray *list = CFBridgingRelease(CFNetworkCopyProxiesForURL((__bridge CFURLRef)u, (__bridge CFDictionaryRef)settings));
    for (NSDictionary *x in list) {
        NSString *type = x[(__bridge NSString *)kCFProxyTypeKey];
        NSString *host = x[(__bridge NSString *)kCFProxyHostNameKey];
        NSNumber *port = x[(__bridge NSString *)kCFProxyPortNumberKey];
        if (!host.length || !port) continue;
        if ([type isEqual:(__bridge NSString *)kCFProxyTypeHTTP] || [type isEqual:(__bridge NSString *)kCFProxyTypeHTTPS]) return [NSString stringWithFormat:@"PROXY %@:%@", host, port];
        if ([type isEqual:(__bridge NSString *)kCFProxyTypeSOCKS]) return [NSString stringWithFormat:@"SOCKS5 %@:%@", host, port];
    }
    return @"DIRECT";
}

// ---------- 明暗 ----------
+ (NSString *)theme { return [NSUserDefaults.standardUserDefaults stringForKey:@"theme"] ?: @"system"; }
+ (BOOL)systemDark { return UIScreen.mainScreen.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark; }
+ (BOOL)dark {
    NSString *t = [self theme];
    return [t isEqual:@"dark"] || (![t isEqual:@"light"] && [self systemDark]);
}
+ (UIColor *)page { return [self dark] ? UIColor.blackColor : [UIColor colorWithRed:0xF5 / 255.0 green:0xF5 / 255.0 blue:0xF7 / 255.0 alpha:1]; }

@end
