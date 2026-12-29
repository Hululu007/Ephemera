#import "Files.h"
#import "MainView.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface Files () <UIDocumentPickerDelegate>
@property (nonatomic, copy) Done done;
@end

static Files *picking;

@implementation Files

+ (NSURL *)box {
    NSURL *u = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    u = [u URLByAppendingPathComponent:[NSString stringWithFormat:@"data/local/picked/%lld", (long long)(NSDate.date.timeIntervalSince1970 * 1000)] isDirectory:YES];
    [NSFileManager.defaultManager createDirectoryAtURL:u withIntermediateDirectories:YES attributes:nil error:nil];
    return u;
}

+ (void)pickFolder:(BOOL)folder many:(BOOL)many done:(Done)done {
    if (picking) picking.done(@[], nil);
    picking = [Files new];
    picking.done = done;
    UIDocumentPickerViewController *v = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[folder ? UTTypeFolder : UTTypeItem] asCopy:NO];
    v.allowsMultipleSelection = many && !folder;
    v.delegate = picking;
    [Core.view presentViewController:v animated:YES completion:nil];
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)v { self.done(@[], nil); picking = nil; }

- (void)documentPicker:(UIDocumentPickerViewController *)v didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    Done done = self.done;
    picking = nil;
    // 选中的东西先抄进程序自己的文件夹：原来那份挪走了也不影响
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSURL *box = [Files box];
        NSMutableArray *out = [NSMutableArray array];
        for (NSURL *u in urls) {
            BOOL open = [u startAccessingSecurityScopedResource];
            NSURL *to = [box URLByAppendingPathComponent:u.lastPathComponent];
            [[NSFileCoordinator new] coordinateReadingItemAtURL:u options:0 error:nil byAccessor:^(NSURL *from) {
                NSNumber *dir = nil;
                [from getResourceValue:&dir forKey:NSURLIsDirectoryKey error:nil];
                int count = 0;
                if (dir.boolValue) { [Files copyTree:from to:to depth:0 count:&count]; [out addObject:to.path]; }
                else if ([NSFileManager.defaultManager copyItemAtURL:from toURL:to error:nil]) [out addObject:to.path];
            }];
            if (open) [u stopAccessingSecurityScopedResource];
        }
        dispatch_async(dispatch_get_main_queue(), ^{ done(out, nil); });
    });
}

/// 和电脑版扫描文件夹的范围一样：最多 8 层、3000 个文件，单个不超过 3 MB
+ (void)copyTree:(NSURL *)from to:(NSURL *)to depth:(int)depth count:(int *)count {
    NSFileManager *m = NSFileManager.defaultManager;
    [m createDirectoryAtURL:to withIntermediateDirectories:YES attributes:nil error:nil];
    if (depth > 8) return;
    for (NSURL *f in [m contentsOfDirectoryAtURL:from includingPropertiesForKeys:@[NSURLIsDirectoryKey, NSURLFileSizeKey] options:NSDirectoryEnumerationSkipsHiddenFiles error:nil]) {
        if (*count >= 3000) return;
        NSNumber *dir = nil, *size = nil;
        [f getResourceValue:&dir forKey:NSURLIsDirectoryKey error:nil];
        [f getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
        NSURL *t = [to URLByAppendingPathComponent:f.lastPathComponent];
        if (dir.boolValue) { if (![f.lastPathComponent isEqual:@"node_modules"]) [self copyTree:f to:t depth:depth + 1 count:count]; }
        else if (size.longLongValue <= 3 << 20) { (*count)++; [m copyItemAtURL:f toURL:t error:nil]; }
    }
}

/// 用别的播放器放这个地址：装了哪个就列哪个，都没有就用系统的分享
+ (void)play:(NSString *)src title:(NSString *)title done:(Done)done {
    NSCharacterSet *ok = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    NSString *q = [src stringByAddingPercentEncodingWithAllowedCharacters:ok];
    if (!q) { done(nil, @"地址不对"); return; }
    NSArray *apps = @[
        @[@"VLC", @"vlc-x-callback://x-callback-url/stream?url="],
        @[@"Infuse", @"infuse://x-callback-url/play?url="],
        @[@"nPlayer", @"nplayer-"],
        @[@"SenPlayer", @"senplayer://x-callback-url/play?url="],
    ];
    UIAlertController *s = [UIAlertController alertControllerWithTitle:nil message:nil preferredStyle:UIAlertControllerStyleActionSheet];
    for (NSArray *a in apps) {
        NSString *link = [a[1] hasSuffix:@"-"] ? [a[1] stringByAppendingString:src] : [a[1] stringByAppendingString:q];
        NSURL *u = [NSURL URLWithString:link];
        if (!u || ![UIApplication.sharedApplication canOpenURL:u]) continue;
        [s addAction:[UIAlertAction actionWithTitle:a[0] style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil]; }]];
    }
    UIView *at = Core.view.view;
    void (^anchor)(UIViewController *) = ^(UIViewController *v) { // 平板上弹窗要有个指着的地方
        v.popoverPresentationController.sourceView = at;
        v.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(at.bounds), CGRectGetMidY(at.bounds), 1, 1);
        v.popoverPresentationController.permittedArrowDirections = 0;
    };
    void (^share)(void) = ^{
        UIActivityViewController *v = [[UIActivityViewController alloc] initWithActivityItems:@[[NSURL URLWithString:src]] applicationActivities:nil];
        anchor(v);
        [Core.view presentViewController:v animated:YES completion:nil];
    };
    if (![NSURL URLWithString:src]) { done(nil, @"地址不对"); return; }
    if (!s.actions.count) share();
    else {
        [s addAction:[UIAlertAction actionWithTitle:@"其他…" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { share(); }]];
        [s addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
        anchor(s);
        [Core.view presentViewController:s animated:YES completion:nil];
    }
    done(@YES, nil);
}

+ (void)show:(NSString *)file {
    NSString *p = [file stringByAddingPercentEncodingWithAllowedCharacters:NSCharacterSet.URLPathAllowedCharacterSet];
    NSURL *u = [NSURL URLWithString:[@"shareddocuments://" stringByAppendingString:p ?: @""]];
    if (u) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
}

@end
