// The page's looks at a picture (who is in it, their hands, its pixels), each made once a session: a fix round lays its
// words out over the shots the last build looked at. Both build paths use these (a shot plan called the finder itself, so
// every rebuild made all of its looks again).
import { findPeople as findPeopleNow, lookAtShot as lookAtShotNow } from '../peopleFinder';
import { rememberLooks } from './lookMemo';

export const findPeople = rememberLooks(findPeopleNow, (people) => people, 400);
/** (these carry the picture's pixels, about 1 MB each) */
export const lookAtShot = rememberLooks(lookAtShotNow, (seen) => seen?.people, 48);
