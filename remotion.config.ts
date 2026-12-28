import { Config } from '@remotion/cli/config';

/**
 * Remotion rendering configuration tuned for Three.js / WebGL 9:16 60 fps output
 * using hardware GPU acceleration (ANGLE D3D11 on NVIDIA GeForce RTX 3050).
 */
Config.setChromiumOpenGlRenderer('angle');
Config.setChromiumFlags({
  'use-angle': 'd3d11',
  'force_high_performance_gpu': true,
  'ignore-gpu-blocklist': true,
  'enable-gpu-rasterization': true,
  'enable-zero-copy': true,
  'disable-software-rasterizer': true,
  'disable-dev-shm-usage': true,
});
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
Config.setCodec('h264');
Config.setPixelFormat('yuv420p');
Config.setOverwriteOutput(true);
Config.setDelayRenderTimeoutInMilliseconds(120000);
Config.setX264Preset('superfast');
