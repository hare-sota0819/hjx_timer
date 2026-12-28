#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
static void roundRect(CGContextRef c,CGRect r,CGFloat radius){CGPathRef p=CGPathCreateWithRoundedRect(r,radius,radius,NULL);CGContextAddPath(c,p);CGContextFillPath(c);CGPathRelease(p);}
int main(){@autoreleasepool{
  NSString *dir=@"assets/Focusdesk.iconset";[[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:NULL];
  int sizes[]={16,32,64,128,256,512,1024};
  for(int j=0;j<7;j++){int size=sizes[j];CGColorSpaceRef space=CGColorSpaceCreateDeviceRGB();CGContextRef c=CGBitmapContextCreate(NULL,size,size,8,size*4,space,kCGImageAlphaPremultipliedLast);CGContextScaleCTM(c,size/1024.,size/1024.);
    CGContextSetRGBFillColor(c,.13,.14,.15,1);roundRect(c,CGRectMake(24,24,976,976),220);
    CGContextSetRGBStrokeColor(c,.34,.38,.35,1);CGContextSetLineWidth(c,3);CGPathRef border=CGPathCreateWithRoundedRect(CGRectMake(31,31,962,962),214,214,NULL);CGContextAddPath(c,border);CGContextStrokePath(c);CGPathRelease(border);
    CGContextSetRGBFillColor(c,.2,.23,.22,1);CGContextFillEllipseInRect(c,CGRectMake(182,182,660,660));
    CGContextSetRGBFillColor(c,.68,.81,.72,1);CGContextMoveToPoint(c,512,512);CGContextAddArc(c,512,512,288,M_PI/2,-M_PI*0.95,1);CGContextClosePath(c);CGContextFillPath(c);
    CGContextSetRGBStrokeColor(c,.50,.57,.53,1);CGContextSetLineWidth(c,6);
    for(int i=0;i<60;i++){CGFloat a=i*M_PI/30;CGFloat inner=i%5==0?303:311;CGContextMoveToPoint(c,512+cos(a)*inner,512+sin(a)*inner);CGContextAddLineToPoint(c,512+cos(a)*323,512+sin(a)*323);CGContextStrokePath(c);}
    CGContextSetRGBFillColor(c,.81,.76,.65,1);CGContextFillEllipseInRect(c,CGRectMake(460,460,104,104));CGContextSetRGBFillColor(c,.91,.86,.75,1);CGContextFillEllipseInRect(c,CGRectMake(475,475,74,74));
    CGImageRef image=CGBitmapContextCreateImage(c);NSMutableArray *names=[NSMutableArray new];
    if(size<=512&&size!=64)[names addObject:[NSString stringWithFormat:@"icon_%dx%d.png",size,size]];
    if(size>=32&&size!=128)[names addObject:[NSString stringWithFormat:@"icon_%dx%d@2x.png",size/2,size/2]];
    for(NSString *name in names){NSURL *url=[NSURL fileURLWithPath:[dir stringByAppendingPathComponent:name]];CGImageDestinationRef output=CGImageDestinationCreateWithURL((__bridge CFURLRef)url,CFSTR("public.png"),1,NULL);CGImageDestinationAddImage(output,image,NULL);CGImageDestinationFinalize(output);CFRelease(output);}
    CGImageRelease(image);CGContextRelease(c);CGColorSpaceRelease(space);
  }
}return 0;}
