// RS-1291: the publish pack (<name>.post.txt): caption, hashtags, alt text and the song's start in Instagram.
import assert from 'node:assert/strict';
import { deliverPublishPack, placesOf, songTitle, postSidecarName, publishPack, publishPackInput, storyCaption } from './publishPack';
import { DIRECTOR_PROP } from './director/directorSession';
import { instagramReportStore } from './instagramExport';

// the Goa brief of RS-1271, lines as the director wrote them (punch-caps, a place title)
const goaStory = 'Goa trip with the boys: the red Thar road trip, beach cafes and the sea, pool jumps, and clubbing all night';
const goa = publishPack({
  story: goaStory,
  lines: [{ text: 'FIVE BOYS. ONE *THAR*. ZERO PLANS.', style: 'punch-caps' }, { text: 'GOA', style: 'landscape-title' }, { text: 'POOL / JUMPS', style: 'punch-caps' }],
  seconds: 23.4,
  song: { name: 'The Nights', fromSec: 51.2, atReelSec: 0, bundled: false },
});
assert.equal(goa.caption.split('\n')[0], 'Five boys. One thar. Zero plans.', 'the all-caps hook as a sentence, emphasis marks gone');
assert.match(goa.caption, /Goa trip with the boys: the red Thar road trip, beach cafes and the sea, pool jumps, and clubbing all night\./);
assert.deepEqual(goa.hashtags, ['goa', 'roadtrip', 'beach', 'poolday', 'boystrip']);
assert.ok(goa.hashtags.length >= 3 && goa.hashtags.length <= 5);
for (const filler of ['the', 'and', 'with', 'all', 'night', 'reels', 'viral', 'fyp', 'explore', 'trending']) assert.ok(!goa.hashtags.includes(filler), filler);
assert.match(goa.alt, /^23-second video of the boys in Goa: a road trip, the beach and the sea, a pool and a night out\./);
assert.match(goa.alt, /On-screen text: “Five boys\. One thar\. Zero plans\.”, “Goa”, “Pool jumps”\./);
assert.match(goa.song!, /“The Nights”.*start it at 0:51; the cuts follow its beat/);
assert.match(goa.text, /^CAPTION\n/);
assert.match(goa.text, /\n#goa #roadtrip #beach #poolday #boystrip\n/);
assert.match(goa.text, /\nALT TEXT\n/);
assert.match(goa.text, /\nSONG\n“The Nights”/);

// a chat brief full of edit instructions: the caption keeps only the trip
assert.equal(storyCaption('make a 25 second Goa reel with my song from 0:15. 5 friends, 3 days of beaches and sunsets'), '5 friends, 3 days of beaches and sunsets.');
assert.equal(storyCaption('keep 9:16, best effects, better captions'), '', 'nothing about the trip: no story line');
assert.equal(storyCaption(undefined), '');

// places: "<Place> trip", "in <Place>", a route map's stops; never a name, never "diaries"
assert.deepEqual(placesOf({ story: 'A weekend in Manali with Rohan', lines: [], people: ['Rohan'] }), ['Manali']);
assert.deepEqual(placesOf({ story: '', lines: [{ text: 'GOA DIARIES', style: 'cinematic-title' }] }), ['Goa']);
assert.deepEqual(placesOf({ story: 'trek with the gang', lines: [{ text: 'DAY 2', style: 'location-tag' }], graphicTexts: ['Pune / Lonavala'] }), ['Pune', 'Lonavala']);
assert.deepEqual(placesOf({ story: 'Rohan and the red Thar', lines: [], people: ['Rohan'] }), [], 'a car or a friend is not a place');

// a trek with named people and shot tags, a bundled song brought in later
const trek = publishPack({
  story: 'Our first summit together, a big feat for us',
  lines: [{ text: 'the view from the top', style: 'cinematic-title' }],
  people: ['Rohan', 'Aman', 'P3'], peopleCount: 3, shotTags: ['scenery', 'scenery', 'people'],
  seconds: 17.9, song: { name: 'Yun Hi Chala Chal', fromSec: 65, atReelSec: 1.2, bundled: true },
});
assert.match(trek.caption, /^The view from the top\n/);
assert.match(trek.caption, /\nWith Rohan and Aman\.$/, 'named friends, not the P3 label');
assert.ok(trek.hashtags.includes('trekking') && trek.hashtags.includes('friends'));
assert.ok(!trek.hashtags.includes('view') && !trek.hashtags.includes('top'), 'a title line is not a place');
assert.match(trek.alt, /^18-second video of two friends: a trek\./);
assert.match(trek.song!, /Reelsmith's library; it is in the video/);

// face groups count strangers too: no number from them alone
assert.match(publishPack({ story: 'Goa trip', lines: [], peopleCount: 13, seconds: 11.5 }).alt, /^12-second video of friends in Goa\./, 'several faces: friends, never "13 friends"');
// a downloaded file's name as Instagram's music search knows the song
assert.equal(songTitle("Char Baj Gaye Full Video - F.A.L.T.U Jackky Bhagnani Hard Kaur Remo D'Souza Sachin-Jigar.mp3"), 'Char Baj Gaye');
assert.equal(songTitle('Mohit_Chauhan_-_Phir_Se_Ud_Chala_(mp3.pm).mp3'), 'Mohit Chauhan - Phir Se Ud Chala');
assert.equal(songTitle('Avicii - The Nights (Lyrics)'), 'Avicii - The Nights');
assert.equal(songTitle('Believer'), 'Believer');
assert.match(publishPack({ lines: [], seconds: 9, song: { name: 'Char Baj Gaye Full Video - F.A.L.T.U', fromSec: 64.8, atReelSec: 0, bundled: false } }).song!, /^“Char Baj Gaye”\. .*start it at 1:05/);
// a song brought in late says so
assert.match(publishPack({ lines: [], seconds: 10, song: { name: 'X', fromSec: 0, atReelSec: 2 } as never }).song!, /coming in 2\.0 s into the reel/);
// nothing to say: still a file, no song section, no invented hashtags
const bare = publishPack({ lines: [], seconds: 8 });
assert.deepEqual(bare.hashtags, []);
assert.doesNotMatch(bare.text, /SONG/);

// from the timeline: the director's saved plan (overlay before its section's line) and the song item
const fps = 30;
const canvas = {
  id: 'rs-dir-1-canvas', kind: 'solid', name: 'canvas', track: 'v1', startFrame: 0, durationInFrames: 700,
  props: { [DIRECTOR_PROP]: { v: 1, fps, treatment: { story: goaStory }, build: { builds: 1, spans: [{ from: 0, to: 12 }, { from: 12, to: 23 }], plan: {
    version: 1, ratio: '9:16', sections: [{ move: 'hold', text: 'ZERO PLANS', textStyle: 'punch-caps' }, { move: 'montage', text: 'GOA', textStyle: 'landscape-title' }],
    overlays: [{ text: 'FIVE BOYS', style: 'punch-caps', from: 0, to: 0 }],
    graphics: [{ graphic: 'route-map', from: 1, to: 1, text: 'Panjim / Anjuna' }, { graphic: 'confetti', from: 1, to: 1, text: 'yay' }],
  } } } },
};
const music = { id: 'rs-dir-1-music', kind: 'audio', name: 'The Nights.mp3', track: 'a1', startFrame: 0, durationInFrames: 700, srcInFrame: 51 * fps, src: '/media/uploads/nights.mp3' };
const input = publishPackInput({ fps, items: [canvas, music] as never }, 23.3);
assert.deepEqual(input.lines.map((l) => l.text), ['FIVE BOYS', 'ZERO PLANS', 'GOA']);
assert.deepEqual(input.graphicTexts, ['Panjim / Anjuna']);
assert.equal(input.story, goaStory);
assert.deepEqual(input.song, { name: 'The Nights', fromSec: 51, atReelSec: 0, bundled: false });
assert.deepEqual(placesOf(input), ['Goa', 'Panjim', 'Anjuna']);

// a hand-made reel: its text items in time order
const hand = publishPackInput({ fps, items: [
  { id: 't2', kind: 'text', name: 't', track: 'v2', startFrame: 60, durationInFrames: 30, props: { text: 'second' } },
  { id: 't1', kind: 'text', name: 't', track: 'v2', startFrame: 0, durationInFrames: 30, props: { text: 'first' } },
] as never }, 3);
assert.deepEqual(hand.lines.map((l) => l.text), ['first', 'second']);

// delivery: named after the delivered video, plain text; a failed write is reported, never thrown
assert.equal(postSidecarName('Hazy Echo.mp4'), 'Hazy Echo.post.txt');
const written: Array<{ name: string; text: string }> = [];
const ok = await deliverPublishPack({ state: { fps, items: [canvas, music] as never }, seconds: 23.3, videoName: 'Goa.mp4', write: async (name, blob) => { written.push({ name, text: await blob.text() }); } });
assert.equal(ok.status, 'written');
assert.equal(written[0]!.name, 'Goa.post.txt');
assert.match(written[0]!.text, /#goa #panjim #roadtrip #beach #boystrip/);
assert.match(written[0]!.text, /start it at 0:51/);
assert.match(instagramReportStore.get()!.post!, /^Caption and hashtags saved as Goa\.post\.txt \(#goa #panjim/);
const bad = await deliverPublishPack({ state: { fps, items: [] as never }, seconds: 1, videoName: 'a.mp4', write: async () => { throw new Error('disk full'); } });
assert.deepEqual(bad, { status: 'failed', message: 'disk full' });
assert.equal(instagramReportStore.get()?.post, 'No post text: disk full', 'the outcome goes under the report');

console.log('publishPack.verify: ok');
