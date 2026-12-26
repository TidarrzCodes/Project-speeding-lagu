import React from 'react';
import { Composition } from 'remotion';
import { JakartaHariIniComposition } from './jakarta-hari-ini/JakartaHariIniComposition';
import {
  FPS,
  TOTAL_FRAMES,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from './jakarta-hari-ini/timeline';
import { Part2SeranaComposition } from './part2-serana/Part2SeranaComposition';
import {
  PART2_FPS,
  PART2_HEIGHT,
  PART2_TOTAL_FRAMES,
  PART2_WIDTH,
} from './part2-serana/timelinePart2';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="JakartaHariIni"
        component={JakartaHariIniComposition}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={VIDEO_WIDTH}
        height={VIDEO_HEIGHT}
      />
      <Composition
        id="Part2Serana60s"
        component={Part2SeranaComposition}
        durationInFrames={PART2_TOTAL_FRAMES}
        fps={PART2_FPS}
        width={PART2_WIDTH}
        height={PART2_HEIGHT}
        defaultProps={{
          qualityMode: undefined,
        }}
      />
    </>
  );
};
