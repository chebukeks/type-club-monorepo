#include <stdbool.h>
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static NSURL *fileURL(const char *path) {
    return [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
}

bool tc_copy_file(const char *path) {
    NSPasteboard *pasteboard = [NSPasteboard generalPasteboard];
    [pasteboard clearContents];
    return [pasteboard writeObjects:@[fileURL(path)]];
}

void tc_print(void *view, const char *path, bool landscape, bool letter) {
    if (@available(macOS 11.0, *)) {
        NSPrintInfo *info = [[NSPrintInfo sharedPrintInfo] copy];
        info.paperSize = letter ? NSMakeSize(612, 792) : NSMakeSize(595.28, 841.89);
        info.orientation = landscape ? NSPaperOrientationLandscape : NSPaperOrientationPortrait;
        info.topMargin = info.bottomMargin = info.leftMargin = info.rightMargin = 0;
        info.jobDisposition = NSPrintSaveJob;
        info.dictionary[NSPrintJobSavingURL] = fileURL(path);
        WKWebView *webView = (__bridge WKWebView *)view;
        NSPrintOperation *operation = [webView printOperationWithPrintInfo:info];
        operation.showsPrintPanel = NO;
        operation.showsProgressPanel = NO;
        [operation runOperation];
    }
}

typedef void (*DragDone)(void *, bool);

@interface TCDragSource : NSObject <NSDraggingSource>
@property(nonatomic) void *token;
@property(nonatomic) DragDone done;
@property(nonatomic, strong) TCDragSource *keepAlive;
@end

@implementation TCDragSource
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return NSDragOperationCopy;
}
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    self.done(self.token, true);
    self.keepAlive = nil;
}
@end

void tc_drag(void *view, const char *path, void *token, DragDone done) {
    NSView *sourceView = (__bridge NSView *)view;
    NSEvent *event = NSApp.currentEvent;
    if (!event || event.window != sourceView.window || !(NSEvent.pressedMouseButtons & 1)) {
        done(token, false);
        return;
    }
    NSURL *url = fileURL(path);
    NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:url];
    NSPoint location = [sourceView convertPoint:event.locationInWindow fromView:nil];
    NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:url.path];
    [item setDraggingFrame:NSMakeRect(location.x - 16, location.y - 16, 32, 32) contents:icon];
    TCDragSource *source = [TCDragSource new];
    source.done = done;
    source.token = token;
    source.keepAlive = source;
    [sourceView beginDraggingSessionWithItems:@[item] event:event source:source];
}
