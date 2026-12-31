// RS-1274: the person matte helper (rs-matte), built like the slow-motion helper (retimeHelper.ts): its Swift source
// (personMatteSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. It needs macOS 12+ (Apple Vision's person segmentation). Without it (another system, no
// Command Line Tools, OPENCHATCUT_MATTE=off) the effects segment each frame with MediaPipe in the page, as before.
import { MATTE_SWIFT } from './personMatteSwift.ts';
import { swiftHelper } from './swiftHelper.ts';

const rs = swiftHelper({
  name: 'matte',
  source: MATTE_SWIFT,
  env: 'OPENCHATCUT_MATTE',
  off: 'person mattes are turned off',
  notMac: 'person mattes ahead of time need a Mac',
  setup: 'the person matte helper could not be set up',
  unavailable: 'the person matte helper is not available',
  unsupported: 'person mattes need macOS 12 or later',
});
export const matteBinPath = rs.binPath;
export const personMatteHelper = rs.helper;
export const resetPersonMatteHelper = rs.reset;
