import type { SceneFactory } from '../api/scene';
import { background } from './background';
import { copperBars } from './copperBars';
import { copperChunky } from './copperChunky';
import { hamEhb } from './hamEhb';
import { dualPlayfield } from './dualPlayfield';
import { bobs } from './bobs';

export const SCENES: SceneFactory[] = [background, copperBars, copperChunky, hamEhb, dualPlayfield, bobs];
