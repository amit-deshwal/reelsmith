// RS-1290: the point tracker helper (rs-track), built like the face helper (facePeopleHelper.ts): its Swift source
// (pointTrackSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. OPENCHATCUT_TRACK names a ready-built helper, or `off`.
import { TRACK_SWIFT } from './pointTrackSwift.ts';
import { swiftHelper } from './swiftHelper.ts';

const rs = swiftHelper({
  name: 'track',
  source: TRACK_SWIFT,
  env: 'OPENCHATCUT_TRACK',
  off: 'tracking is turned off',
  notMac: 'following a moving thing needs a Mac',
  setup: 'the tracker could not be set up',
  unavailable: 'the tracker is not available',
  unsupported: 'tracking needs macOS 11 or later',
});
export const trackBinPath = rs.binPath;
export const trackHelper = rs.helper;
