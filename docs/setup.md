# Ambilight Studio setup and troubleshooting

[Back to Ambilight Studio](../README.md)

The web app listens on a random loopback port. Native capture continues when you close the tab. The macOS host uses ScreenCaptureKit with SDR or HDR edge capture and 48 kHz stereo audio. Settings and diagnostics are stored under `~/Library/Application Support/Ambilight Studio`. The runtime folder contains the strip preview, capture rates and interruption history.

On **Windows x64**, extract the entire download and run **Ambilight Studio.exe**. Double-click the tray icon to open the panel or right-click for capture controls and Quit. Settings and diagnostics are in `%LOCALAPPDATA%\Ambilight Studio`. Choose **Windows display** for SDR edge capture on the chosen display. Windows audio uses WASAPI loopback on the default playback device. Restart capture after switching playback devices. Chrome sharing is also available. Windows updates are manual.

## Appearance

Open **Theme** in the header. On small screens, use the circular swatch next to the Studio logo. Studio, Glacier and Ember use multicolor accents. Graphite is grayscale, Titanium is cool gray and Sandstone is warm beige. The palette changes the web logo, browser tab icon, controls and static background.

Studio saves the selection immediately in your local settings. Switching themes leaves unsaved lighting edits, preview colors and LED output alone.

## Output monitor

Use the expand icon beside the status indicator to enter fullscreen in supported browsers. Press Escape or click it again to return. On Lighting, the screen illustration uses colors from the 48 strip samples. The audio meters show the current normalized level for each band and its recent peaks, with each bar covering 60 milliseconds. The percentages describe Studio’s audio analysis, not the system volume.

## Capture settings

Under **Capture → Display**, choose **Follow primary display** or select a specific connected monitor. This choice saves immediately, even when the control panel moves to a different screen. If the chosen screen disconnects, native picture capture pauses until it returns or you choose another screen. Audio-only mode and Chrome sharing use their own sources. The strip layout is shared across monitors.

Choose **Capture** to switch between native display capture and Chrome sharing. Source buttons act immediately. Apply settings to save the resolution and FPS target. Native uses the source pixel dimensions. At 5120 × 1440, the 75%, 50% and 25% options give 3840 × 1080, 2560 × 720 and 1280 × 360. The preview follows the source aspect ratio and the strip layout retains your saved LED counts. The engine accepts even dimensions up to 8192 pixels per side and 8192 × 4320 pixels total.

Select **Capture → Show live edges** for a local preview of the sampled area before lighting effects. The center stays blank. The preview scales strip thickness and length together, so shallow strips can appear very thin. Leaving Capture or hiding the tab returns to the illustration. Studio holds the latest edge thumbnail in memory for the active capture session. The disk strip preview contains LED colors only.

**Capture → Sync frame rate** sets one target for native or Chrome capture, both live previews and the outgoing WLED stream. The default is 60 fps. Existing setups use the lower of the previous capture and streaming targets. Studio reads the maximum from the connected WLED LED settings page and remembers it for that controller. Studio caps the target at 60 fps, or lower when the controller reports a smaller limit. This does not change the controller’s saved effects settings.

The preview counter shows actual redraws. Static edges may produce no new frames, and a browser cannot display more than its refresh rate. High targets can overload the controller or network. Reduce the target if lights stutter.

On macOS, choose **Mac display** for native edge capture. Studio requests a separate ScreenCaptureKit crop for each enabled edge with LEDs. The sampling mode and depth determine the strip thickness (1–48 pixels at the chosen resolution, with 0 selecting the outermost pixel). Four samples span the selected strip from the outermost pixel to the innermost. Odd widths are scaled into even NV12 buffers without widening the source crop. Screen Extension uses 14 pixels. Black-bar detection stays inside these strips, so a wider border can leave the LEDs dark. Audio-only mode registers no screen output.


## HDR capture

In **Advanced → Capture → HDR capture**, choose **Auto** to follow the selected display’s available brightness headroom, **HDR** to request HDR even when no extra headroom is reported, or **SDR** to keep the previous behavior. SDR is the default. Native HDR requires Apple Silicon and macOS 15 or later. Chrome sharing and macOS 14 use SDR.

**HDR · Tone mapped** means Studio received a floating-point HDR capture stream. An SDR window can still appear inside that stream. If HDR capture fails, Studio retries in SDR. Restart capture to request HDR again.

Studio maps extended linear sRGB edge colors into the LED strip’s 8-bit output range. Under **Highlight mapping**, start with **Balanced**. Choose **Preserve highlights** for more separation between bright areas or **Bright** to clip at reference white. In **Color → HDR reference white**, increase the reference to reduce brightness and keep more highlight detail. The scale treats relative white as 203 nits. This is a mapping convention, not a measurement of your display. The calibration preview simulates six brightness levels.

## Chrome capture

Open the local web app in Chrome and click **Capture → Chrome share…**. Select a tab, window or entire screen. To use sound modes, select a tab and include tab audio in the chooser. A shared window or screen may have no audio. Chrome needs its own macOS permission for window and screen sharing.

Keep the sharing Studio tab open. Switching tabs is fine. **Change Chrome share…** replaces the source. **Mac display** returns to native capture. Chrome’s Stop sharing button or closing the Studio tab stops browser capture and lighting output. The next app launch starts with the Mac display. Chrome capture uses the same local lighting engine. Chrome grants access to the entire selected surface. The sharing page reads only the enabled strips into pixel buffers and sends those strips and any requested audio over loopback. Choose a single tab or window to limit the surface Chrome shares.

## WLED connectivity

Studio remembers strip layouts by controller IP address. When you switch to a different LED count, Studio starts with a proportional edge split and no assigned objects. A new controller with the same count can reuse your existing layout. Returning to a saved address restores its layout if it fits. Confirm the physical counts in **Advanced → Strip → Wiring**. If you replaced only the controller, check the total LED count in WLED before switching.

Open **Advanced → Connections → Connection health**. Studio keeps the last 60 checks in memory for the saved WLED address. Changing controllers or quitting Studio clears the history. The panel refreshes with local status about every five seconds. When capture is stopped, choose **Test connection** for a fresh reading.

- **Wi-Fi** measures the controller’s link to its access point. Taller bars mean a stronger signal. A reading of −55 dBm is stronger than −75 dBm. The panel flags −67 dBm or lower as a reason to investigate, not proof of a fault.
- **HTTP response** measures a status request. Jitter averages the absolute difference between consecutive successful response times. A run of missed checks counts as one interruption. LED packets use a separate UDP stream, so a missed check alone does not prove an LED frame was lost.
- **Uptime** dropping suggests a restart. If this coincides with bright scenes, check controller power as well as reception. **Free heap** is available controller memory. **WLED FPS** is the measured LED rate and may drop during still scenes.
- Missing readings appear as dashes. Studio requests [WLED state and info](https://kno.wled.ge/interfaces/json-api/) together and can fall back to power checks on older controllers.

In **Connections**, choose **Open WLED settings ↗** to open the controller’s configuration in a new tab. The link uses the address currently in the field, even before you save it. It works independently of Studio’s status check.

With a valid controller address saved, capture and local preview can start while WLED is unreachable. Studio waits for the controller to report power on before sending lighting data. When status is unavailable, **Send without power confirmation** tries direct streaming for the current session. This may turn the strip on. During streaming, a missing HTTP reply leaves the existing DDP or DNRGB stream running. A confirmed power-off stops the stream. Studio keeps checking and resumes once WLED reports power on. If HTTP is unreachable, use Pause Sync or Stop Capture to stop sending immediately. Capture diagnostics shows HTTP response time, missed checks and recovery events. UDP has no delivery acknowledgement.

## Optional Home Assistant controls

Create a private `mqtt.json` file in the application support folder with your own broker settings. Use a unique clientId for this Mac. Add username and password if required and restrict file permissions to your account. Enable Home Assistant MQTT controls in Connections.

```json
{"host":"broker.example.com","port":8883,"tls":true,"clientId":"studio-mac","deviceName":"Ambilight Studio Mac","topicPrefix":"studio"}
```

### Layout segments

In **Advanced → Strip → Wiring**, set the four edge totals, start corner, direction and offset. Include all LEDs on each run. Switch to **Layout** and choose **+ Add object** for an individual object or **Desk + speakers** to divide a free bottom edge into three sections. The preset starts each speaker at about 10% of the run. On a 224 LED run that leaves 180 LEDs for the desk.

Choose an object in the preview or the list. Open **LED range & sampling** to change its edge, LED range and screen sampling. Count from 1 at the left of a horizontal edge or the top of a vertical edge, as you face the screen. Enter the first LED and the number of LEDs in the segment. Ranges on the same edge cannot overlap. Unassigned LEDs remain on the display. Disabling an edge turns off its objects too.

**Follow edge** preserves existing sampling. **Full edge** spreads the edge over this object. **Reverse edge** flips that spread. **First corner** and **Last corner** repeat one end of the edge. A configured corner gap still applies.

Enter the monitor diagonal, desk width and each speaker cabinet height (without the stand) in inches. Values accept tenths of an inch. The preview derives the monitor width and height from the capture aspect ratio and fits measured objects to a shared scale. The starting estimates are 49 inches for the monitor and 12 inches for free-standing speakers. Drag objects to place them or enter positions as percentages. These controls only affect the drawing. Switch to **Wiring** for calibration. The editor previews current strip colors on the draft layout. Choose **Apply settings** to save the layout and change the lighting. Lighting shows the saved objects using the nearest of 48 live LED samples. With no stream the layout uses illustrative theme colors.

#### Choose a lighting source for each object

Choose the main mode in **Lighting**. In **Advanced → Strip → Layout**, select an object and set **Lighting source**. **Follow main mode** is the default. Fixed sources stay in effect when you switch the main mode. LEDs outside the named segments continue to use the main mode.

For a screen-synced display and desk with sound-reactive speakers, select **Screen sync** as the main mode. Select one speaker, choose **Audio only**, then **Use for both speakers**. Choose **Screen only** on the desk if it should stay on screen sync even when you switch modes. Select **Apply settings**.

**Audio only** responds independently of the picture, including during black scenes. **Screen + audio** applies sound to the screen colors. The audio settings have separate effects for these two sources. Combined intensity affects only the combined segments. If Chrome sharing was started without audio, share again with tab audio enabled.

#### Corner speaker mounts

Select **Fit corners** in **Advanced → Strip** to attach an existing speaker pair to a desk. New **Desk + speakers** layouts start with this arrangement. Choose a speaker and drag horizontally to set the percentage of the cabinet outside the desk edge. Drag vertically to change the clearance between the cabinet and the desktop. The initial estimates are 35% overhang, 5 inches of clearance and an 8.5-inch cabinet. Enter your own measurements to match your hardware.

Choose **Free** under **Placement** to position a speaker independently. Under **Speaker stand**, adjust **Stem width** as a percentage of cabinet width and turn **Show base** on or off. **Copy to other stand** copies only these two settings. Choose **Apply settings** to save. These placement controls change only the illustration.
