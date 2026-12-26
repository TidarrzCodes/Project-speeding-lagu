export type Vec3 = [number, number, number];

export type ActId = 'act1' | 'act2' | 'act3' | 'act4';

export type TrafficLightState = 'red' | 'yellow' | 'green';

export type FacialExpression =
  | 'smile'
  | 'neutral'
  | 'shocked'
  | 'guilty'
  | 'unconscious';

export type SkinArmType = 'classic' | 'slim';

export type CharacterId = 'pajeroDriver' | 'girlfriend' | 'ferrariDriver';

export type VehicleId = 'pajero' | 'ferrari' | 'truck';

export interface FrameRange {
  readonly start: number;
  readonly end: number;
}

export interface ActDefinition extends FrameRange {
  readonly id: ActId;
  readonly duration: number;
  readonly songStartSec: number;
  readonly songEndSec: number;
}

export interface ShotMarker extends FrameRange {
  readonly id: string;
  readonly label: string;
}

export interface CharacterPose {
  /** Root position [x, y, z] in parent or world space (meters). */
  position?: Vec3;
  /** Root Euler rotation [x, y, z] in radians. */
  rotation?: Vec3;
  /** Optional uniform scale multiplier (1.0 ≈ 1.8m Minecraft player height). */
  scale?: number;
  /** Head Euler rotation [pitch, yaw, roll] in radians. */
  head: Vec3;
  /** Torso Euler rotation [pitch, yaw, roll] in radians. */
  torso: Vec3;
  /** Left arm shoulder Euler rotation [x, y, z] in radians. */
  leftArm: Vec3;
  /** Right arm shoulder Euler rotation [x, y, z] in radians. */
  rightArm: Vec3;
  /** Left leg hip Euler rotation [x, y, z] in radians. */
  leftLeg: Vec3;
  /** Right leg hip Euler rotation [x, y, z] in radians. */
  rightLeg: Vec3;
  /** Active facial overlay expression. */
  expression?: FacialExpression;
  /** Expression overlay opacity / transition factor in [0, 1]. */
  expressionIntensity?: number;
}

export interface VehicleLightConfig {
  /** Headlight intensity multiplier (0 = off, 1 = normal low beam, >1 = bright). */
  headlights: number;
  /** Taillight / brake light intensity multiplier (0 = off, 0.35 = running, 1 = braking). */
  brakeLights: number;
  /** Optional left headlight flicker multiplier in [0, 1] (e.g. damaged Act 4). */
  leftHeadlightFlicker?: number;
  /** Optional right headlight flicker multiplier in [0, 1]. */
  rightHeadlightFlicker?: number;
  /** Hazard blinkers intensity in [0, 1] (computed deterministically from frame). */
  hazardBlink?: number;
  /** Interior cabin fill glow so seated characters remain readable in night rain. */
  cabinLight?: number;
  /** Optional headlight color hex override (defaults to cool xenon white). */
  headlightColor?: string;
  /** Optional brake light color hex override (defaults to crimson red). */
  brakeLightColor?: string;
  /** Optional hazard indicator color hex override (defaults to amber). */
  hazardColor?: string;
}

export interface VehicleTransform {
  /** World-space vehicle root position [x, y, z] (meters; wheels contact y = 0 on road). */
  position: Vec3;
  /** World-space vehicle Euler rotation [pitch, yaw, roll] in radians. */
  rotation: Vec3;
  /** Cumulative wheel rotation angle around local axle in radians. */
  wheelSpinRad: number;
  /** Front wheel steering angle in radians (+ left, - right). */
  steerAngleRad: number;
  /** Optional suspension pitch offset in radians (acceleration squat / braking dive). */
  suspensionPitchRad?: number;
  /** Optional suspension body roll offset in radians. */
  suspensionRollRad?: number;
  /** Forward speed in meters per second. */
  speedMps?: number;
  /** Procedural front-end crush severity in [0, 1] (0 = intact, 1 = crushed). */
  crushAmount?: number;
}

export interface ModelNormalization {
  /** Uniform scale applied to raw GLB so it matches real-world meters. */
  scale: number;
  /** Euler rotation [x, y, z] in radians aligning model to +Z forward and +Y up. */
  rotation: Vec3;
  /** Translation offset [x, y, z] in normalized meters so wheels sit on Y = 0 and X/Z centered. */
  offset: Vec3;
  /** Normalized bounding box extents [width, height, length] in meters. */
  dimensions: Vec3;
  /** Approximate driver seat center [x, y, z] in normalized +Z-forward vehicle coordinates. */
  driverSeat?: Vec3;
  /** Approximate front passenger seat center [x, y, z] in normalized +Z-forward vehicle coordinates. */
  passengerSeat?: Vec3;
  /** Normalized wheel radius in meters for converting distance traveled to wheelSpinRad. */
  wheelRadius?: number;
}

export interface CameraPose {
  /** World-space camera position [x, y, z]. */
  position: Vec3;
  /** World-space camera lookAt target [x, y, z]. */
  target: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
  /** Camera roll / Dutch angle in radians. */
  roll?: number;
  /** Multiplier for the camera-rigged soft fill light intensity (default 1.0). */
  fillLightIntensity?: number;
  /** Override for camera-rigged soft fill light distance in meters (default 10). */
  fillLightDistance?: number;
  /** Organic deterministic handheld / gimbal breathing amplitude [0..1] (default 0.28). */
  handheldIntensity?: number;
  /** Diagnostic shot identifier. */
  shotId?: string;
}

export interface LyricLine {
  /** Stable React key. */
  id: string;
  /** Inclusive start frame at 60 fps. */
  startFrame: number;
  /** Exclusive end frame at 60 fps. */
  endFrame: number;
  /** Main Indonesian lyric text. */
  text: string;
  /** Optional secondary echo line or subtitle. */
  subtext?: string;
  /** TikTok safe-zone placement preference. */
  placement?: 'upper-center' | 'lower-safe';
}
