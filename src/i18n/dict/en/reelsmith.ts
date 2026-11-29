// Reelsmith additions to the EN dictionary (key = Chinese original). Kept out of the upstream field files to avoid merge conflicts.
export default {
  // Cancel button on a running model download
  '停止下载；已下载完的文件会保留，下次从这里继续': 'Stop the download. Files already finished are kept, so the next Download carries on from them.',
  // Transcription language choices added for Hindi/Marathi speech (RS-501)
  '印地语（hi）': 'Hindi (hi)',
  '马拉地语（mr）': 'Marathi (mr)',
  '已到达编辑词流边界': 'Reached the edge of the edited word stream',
  '编辑词流区间': 'Edited word-stream range',
  '源区间': 'Source range',
  '锁定轨道': 'Lock track',
  '查看内容': 'View content',
  // Skill summaries upstream never translated (Skills tab).
  '把带货、游戏、访谈、教学、娱乐、体育、音乐或混合直播录屏剪成有证据、可发布的高光切片。':
    'Cut livestream recordings (shopping, gaming, interviews, teaching, entertainment, sports, music or mixed) into evidence-backed highlight clips ready to post.',
  '把新闻素材粗剪为一条内容完整、逻辑清晰、节奏紧凑的新闻短视频，不加任何外部声音。':
    'Rough-cut news footage into a complete, clear, tightly paced short news video, with no added outside audio.',
  '把重复流程或想法做成可复用的自定义技能（SKILL.md），并安装到本机技能目录。':
    'Turn a repeated workflow or idea into a reusable custom skill (SKILL.md) and install it in the local skills folder.',
  // Caption translation menus: show English language names (the endonym is still what is sent to the translator).
  '日本語': 'Japanese',
  '한국어': 'Korean',
  // RS-1277: selection mode is how the user points at what to change
  '选择模式：在画面上拖框选区作为引用': 'Point mode: circle what to change on the frame, or drag on the ruler to mark a span',
  '选择模式：点片段 / 拖画布 / 选文字稿作为引用': 'Point at what to change: circle part of the frame, drag on the ruler for a span, or click a clip',
  'Español': 'Spanish',
  'Français': 'French',
  'Deutsch': 'German',
  'Português': 'Portuguese',
} as Record<string, string>;
