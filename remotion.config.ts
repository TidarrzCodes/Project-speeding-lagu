import { Config } from '@remotion/cli/config';

/**
 * Remotion rendering configuration tuned for Three.js / WebGL 9:16 60 fps output.
 * Auto-selects ANGLE D3D11 on Windows and ANGLE EGL on Linux GPU servers.
 */
if (process.platform === 'win32') {
  Config.setChromiumOpenGlRenderer('angle');
  Config.setChromiumFlags({
    'use-angle': 'd3d11',
    'ignore-gpu-blocklist': true,
  });
} else {
  Config.setChromeMode('chrome-for-testing');
  Config.setChromiumOpenGlRenderer('angle-egl');
  Config.setChromiumFlags({
    'ignore-gpu-blocklist': true,
    'disable-dev-shm-usage': true,
  });
}
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
Config.setCodec('h264');
Config.setPixelFormat('yuv420p');
Config.setOverwriteOutput(true);
Config.setDelayRenderTimeoutInMilliseconds(120000);
