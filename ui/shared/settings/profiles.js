var profiles={
 Standard:{Smooth:125,Blend:0,Glow:0},
 Gaming:{Smooth:40,Blend:0,Glow:0},
 Cinema:{Smooth:300,Blend:32,Glow:4},
 Zen:{Smooth:850,Blend:60,Glow:12}
};
// @ui shared/settings/add-profiles.js
var step=0, expiry, updatePattern, beforeCalibration, patternQueue=Promise.resolve();
