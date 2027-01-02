// Protocol and wire order alone cannot tell us the actual LED spectrum.
var stripModels={
 choose:'Select your strip…',ws2811:'WS2811 · RGB strip',pixel:'WS2811 · 8 mm pixel string',
 ws2812b:'WS2812B · RGB strip',ws2813:'WS2813 · RGB strip',ws2815:'WS2815 · RGB strip',
 sk6812:'SK6812 · RGBW',generic:'Generic RGB · neutral'
};
// @ui shared/calibration/strip-preset.js
var calMethod='Manual';
// @ui shared/calibration/set-method.js

// Each reading covers 250 ms. Target a typical loud passage at 65% of
// the helper's exponential meter, leaving room for stronger transients.
