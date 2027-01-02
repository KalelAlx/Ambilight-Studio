// @ui shared/preview/preview-slot.js
// LED intensities need a display curve on a dark UI. Scale the triplet
// together before spatial falloff so hue, black and the soft boundary survive.
// @ui shared/preview/display-strip-colors.js
// Convert LED drive levels into display colors. Saved white is the visual
// reference while the user edits direct gains. Never modify the helper frame.
// @ui shared/preview/relative-to-white.js
// The display, wall light and LED tape all share this rectangle. One design
// unit is the same distance in both directions, regardless of aspect ratio.
var glowMargin=12;
function monitorBounds(size){
 var scale=Math.min(320/size.width,240/size.height);
 var w=size.width*scale,h=size.height*scale;
 return {x:200-w/2,y:40,w:w,h:h,bottom:40+h,canvasHeight:Math.ceil(h+102)};
}
// @ui shared/preview/wall-light.js
// Mirror Tuning.Correct for the draft preview without sending settings to WLED.
