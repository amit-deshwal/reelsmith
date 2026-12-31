// RS-1282: the face helper (rs-faces), built like the person matte helper (personMatteHelper.ts): its Swift source
// (facePeopleSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. Needs macOS 12+. OPENCHATCUT_FACES names a ready-built helper, or `off`.
import { FACES_SWIFT } from './facePeopleSwift.ts';
import { swiftHelper } from './swiftHelper.ts';

const rs = swiftHelper({
  name: 'faces',
  source: FACES_SWIFT,
  env: 'OPENCHATCUT_FACES',
  off: 'face reading is turned off',
  notMac: 'telling people apart needs a Mac',
  setup: 'the face helper could not be set up',
  unavailable: 'the face helper is not available',
  unsupported: 'telling people apart needs macOS 12 or later',
});
export const facesBinPath = rs.binPath;
export const facesHelper = rs.helper;
