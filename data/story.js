/**
 * 《雾港来信》 demo story graph.
 *
 * 这是"内容"层：引擎代码不需要改，只改这个文件就能换剧情。
 * 节点类型：scene（影像+台词）/ choice（影像+选项）/ branch（纯逻辑跳转）/ ending（结局）
 *
 * 时间单位：秒。lines[].t 是相对本节点开始的秒数（node.start 之后）。
 * 占位视频统一 8 秒，替换成成片后把 duration / t 改成实际值即可。
 */
window.FMV_STORY = {
  id: "fog-harbor",
  title: "港风枪战",
  titleEn: "FOG HARBOR LETTERS",
  subtitle: "枪战一触即发。",
  version: "0.1.0 · DEMO",
  start: "n_open",
  menu: {
    video: "assets/videos/menu.mp4",
    poster: "assets/posters/menu.jpg",
    bgm: "assets/bgm/fog.m4a",
  },

  chapters: [
    { id: "ch1", title: "第一章 · 激战", node: "n_open", desc: "教堂里敌人源源不断。" },
    { id: "ch2", title: "第二章 · 灯塔", node: "n_lighthouse", desc: "白塔的灯亮了，七年来第一次。" },
    { id: "ch3", title: "第三章 · 潮汐", node: "n_boat", desc: "船驶向雾的尽头，天亮之前必须做出选择。" },
  ],

  endings: [
    {
      id: "e1",
      title: "潮汐尽头",
      rank: "TRUE END",
      desc: "你选择把信交还给它真正的主人。雾散之后，还有下一座灯塔。",
    },
    {
      id: "e2",
      title: "无人签收",
      rank: "BAD END",
      desc: "你报了警，也失去了那艘船。有些信，注定只能退回到寄件人手里。",
    },
    {
      id: "e3",
      title: "雾中回信",
      rank: "NORMAL END",
      desc: "你留下了信，也留下了他。第二年的雾，比往年少了一些。",
    },
    {
      id: "e4",
      title: "未寄出的第七年",
      rank: "BAD END",
      desc: "你烧掉了信。灰烬里没有答案，只有第七年的冬天。",
    },
  ],

  nodes: {
    n_open: {
      type: "scene",
      chapter: "ch1",
      sceneTitle: "雾港",
      video: "assets/videos/01_harbor.mp4",
      poster: "assets/posters/01_harbor.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "", text: "雾港的雾，一年有三百天。" },
        { t: 3.0, who: "", text: "剩下的六十五天，人们在雾里等一艘不会靠岸的船。" },
        { t: 5.5, who: "", text: "第七年，我收到了一封不该存在的信。" },
      ],
      next: "n_letter",
    },

    n_letter: {
      type: "choice",
      chapter: "ch1",
      sceneTitle: "来信",
      video: "assets/videos/02_letter.mp4",
      poster: "assets/posters/02_letter.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "林夏", text: "收件人是我。邮戳是七年前。" },
        { t: 3.1, who: "林夏", text: "寄件人一栏，写着沈砚。" },
        { t: 5.3, who: "林夏", text: "他失踪的那天，也是这么大的雾。" },
      ],
choiceAt: 6.0,
      prompt: "敌人紧追不放。",
      options: [
        {
          text: "跳崖",
          hint: "总之就是jump",
          add: { trust: 1 },
          set: { route: "lighthouse" },
          next: "n_lighthouse",
        },
        {
          text: "观察四周",
          hint: "先弄清楚发生了什么",
          add: { doubt: 1 },
          set: { route: "postoffice" },
          next: "n_postoffice",
        },
      ],
      next: "n_lighthouse",
    },

    n_postmark: {
      type: "scene",
      chapter: "ch1",
      sceneTitle: "邮戳",
      video: "assets/videos/04_postmark.mp4",
      poster: "assets/posters/04_postmark.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "林夏", text: "邮局的旧档案里，七年前那批信，全部以「查无此人」退回。" },
        { t: 3.6, who: "老周", text: "沈砚？那孩子……那年冬天就没了。" },
        { t: 6.0, who: "林夏", text: "可这张邮票背面，有一行新墨：别去灯塔。" },
      ],
      next: "n_read",
    },

    n_read: {
      type: "choice",
      chapter: "ch1",
      sceneTitle: "信纸",
      video: "assets/videos/03_read.mp4",
      poster: "assets/posters/03_read.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "沈砚（信）", text: "林夏，如果你还记得白塔的灯，就在第七年的雾夜来见我。" },
        { t: 3.8, who: "林夏", text: "字迹是他的。连写「夏」字时那个多余的顿笔，都是。" },
        { t: 6.0, who: "林夏", text: "信封里还夹着一张今晚的船票。" },
      ],
      choiceAt: 7.0,
      prompt: "敌人紧追不放。",
      options: [
        {
          text: "跳崖",
          hint: "总之就是jump",
          add: { trust: 1 },
          set: { route: "lighthouse" },
          next: "n_lighthouse",
        },
        {
          text: "观察四周",
          hint: "先弄清楚发生了什么",
          add: { doubt: 1 },
          set: { route: "postoffice" },
          next: "n_postoffice",
        },
      ],
      next: "n_lighthouse",
    },

    n_postoffice: {
      type: "scene",
      chapter: "ch1",
      sceneTitle: "旧邮局",
      video: "assets/videos/06_postoffice.mp4",
      poster: "assets/posters/06_postoffice.jpg",
      bgm: "assets/bgm/tension.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "老周", text: "我劝过你，别查这封信。" },
        { t: 3.2, who: "林夏", text: "抽屉里有一叠退回的信，收件人全是我。" },
        { t: 5.8, who: "老周", text: "他每年都寄。第七年，他终于自己来了。" },
      ],
      next: "n_lighthouse",
    },

    n_lighthouse: {
      type: "scene",
      chapter: "ch2",
      sceneTitle: "白塔",
      video: "assets/videos/05_lighthouse.mp4",
      poster: "assets/posters/05_lighthouse.jpg",
      bgm: "assets/bgm/tension.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "", text: "白塔的灯亮了。七年来第一次。" },
        { t: 3.2, who: "沈砚", text: "你比信上写的，晚到了十分钟。" },
        { t: 5.8, who: "林夏", text: "他站在光里，和七年前一模一样。" },
      ],
      next: "n_gate",
    },

    n_gate: {
      type: "branch",
      next: [
        { if: { doubt: { gte: 2 } }, to: "n_shadow" },
        { to: "n_keeper" },
      ],
    },

    n_shadow: {
      type: "scene",
      chapter: "ch2",
      sceneTitle: "黑伞",
      video: "assets/videos/01_harbor.mp4",
      start: 1.0,
      poster: "assets/posters/01_harbor.jpg",
      bgm: "assets/bgm/tension.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "林夏", text: "身后有人叫我的名字。回头时，只有一把黑伞立在雾里。" },
        { t: 3.6, who: "老周（画外）", text: "别回头。" },
        { t: 6.0, who: "", text: "我攥紧信，往灯塔走。" },
      ],
      next: "n_keeper",
    },

    n_keeper: {
      type: "scene",
      chapter: "ch2",
      sceneTitle: "值班室",
      video: "assets/videos/09_stay.mp4",
      poster: "assets/posters/09_stay.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "沈砚", text: "那年我上了那艘船。船没有沉，只是开去了一个不在地图上的地方。" },
        { t: 3.8, who: "林夏", text: "他给我倒了一杯热水。杯沿有一道缺口，和记忆里一样。" },
        { t: 6.0, who: "沈砚", text: "今晚还有一班船。你愿意跟我走吗？" },
      ],
      next: "n_pier",
    },

    n_pier: {
      type: "choice",
      chapter: "ch2",
      sceneTitle: "码头",
      video: "assets/videos/07_boat.mp4",
      poster: "assets/posters/07_boat.jpg",
      bgm: "assets/bgm/tension.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "", text: "午夜的码头，雾比来时更厚。" },
        { t: 3.0, who: "沈砚", text: "上船，或者忘了我。" },
      ],
      choiceAt: 4.8,
      timeout: 10,
      timeoutNext: "n_end_police",
      prompt: "船梯就在脚下。",
      options: [
        {
          text: "跟他上船",
          hint: "需要足够的信任",
          require: { trust: { gte: 2 } },
          lockText: "信任不足：你还不敢把命交给一个消失了七年的人。",
          add: { trust: 1 },
          next: "n_boat",
        },
        {
          text: "后退，报警",
          hint: "让警察来处理这封信",
          add: { doubt: 1 },
          next: "n_end_police",
        },
      ],
      next: "n_end_police",
    },

    n_boat: {
      type: "scene",
      chapter: "ch3",
      sceneTitle: "离岸",
      video: "assets/videos/07_boat.mp4",
      start: 4.6,
      poster: "assets/posters/07_boat.jpg",
      bgm: "assets/bgm/dawn.m4a",
      duration: 8,
      lines: [
        { t: 0.3, who: "沈砚", text: "上了船，就回不了头。" },
        { t: 1.9, who: "林夏", text: "船离岸时，我听见港口的方向传来一声钟响。" },
      ],
      next: "n_final",
    },

    n_final: {
      type: "choice",
      chapter: "ch3",
      sceneTitle: "潮汐",
      video: "assets/videos/10_dawn.mp4",
      poster: "assets/posters/10_dawn.jpg",
      bgm: "assets/bgm/dawn.m4a",
      duration: 8,
      lines: [
        { t: 0.8, who: "", text: "天亮之前，船停在雾的尽头。" },
        { t: 3.2, who: "沈砚", text: "把信给我。这样，你就能回去。" },
        { t: 5.8, who: "林夏", text: "信在我口袋里，被体温焐得发软。" },
      ],
      choiceAt: 7.0,
      prompt: "最后一封信，交给谁？",
      options: [
        {
          text: "把信交给他",
          hint: "相信他会替你保管",
          set: { final: "give" },
          next: "n_end_true",
        },
        {
          text: "把信留在自己手里",
          hint: "有些答案，要自己留着",
          set: { final: "keep" },
          next: "n_end_fog",
        },
        {
          text: "烧掉这封信",
          hint: "让七年前的字，回到七年前",
          set: { final: "burn" },
          next: "n_end_unsent",
        },
      ],
      next: "n_end_fog",
    },

    n_end_true: {
      type: "ending",
      chapter: "ch3",
      sceneTitle: "潮汐尽头",
      video: "assets/videos/10_dawn.mp4",
      poster: "assets/posters/10_dawn.jpg",
      bgm: "assets/bgm/dawn.m4a",
      duration: 8,
      ending: "e1",
      lines: [
        { t: 0.8, who: "沈砚", text: "这一次，换我等你。" },
        { t: 3.4, who: "", text: "船继续向北。雾散的时候，我看见了另一座灯塔。" },
      ],
    },

    n_end_police: {
      type: "ending",
      chapter: "ch2",
      sceneTitle: "警笛",
      video: "assets/videos/08_police.mp4",
      poster: "assets/posters/08_police.jpg",
      bgm: "assets/bgm/tension.m4a",
      duration: 8,
      ending: "e2",
      lines: [
        { t: 0.8, who: "", text: "警笛撕开雾。船灯熄了。" },
        { t: 3.2, who: "林夏", text: "他们打捞了三天，什么也没有。" },
        { t: 5.6, who: "", text: "只有那封信，还躺在我的口袋里。" },
      ],
    },

    n_end_fog: {
      type: "ending",
      chapter: "ch3",
      sceneTitle: "雾中回信",
      video: "assets/videos/09_stay.mp4",
      poster: "assets/posters/09_stay.jpg",
      bgm: "assets/bgm/fog.m4a",
      duration: 8,
      ending: "e3",
      lines: [
        { t: 0.8, who: "林夏", text: "信我留着。你走吧。" },
        { t: 3.4, who: "", text: "第二年，雾港的雾少了十天。我收到一张没有邮戳的明信片。" },
        { t: 6.0, who: "", text: "上面只有两个字：谢谢。" },
      ],
    },

    n_end_unsent: {
      type: "ending",
      chapter: "ch3",
      sceneTitle: "未寄出",
      video: "assets/videos/02_letter.mp4",
      poster: "assets/posters/02_letter.jpg",
      bgm: "assets/bgm/dawn.m4a",
      duration: 8,
      ending: "e4",
      lines: [
        { t: 0.8, who: "", text: "火苗舔上信纸。七年前的字，一行一行变成灰。" },
        { t: 3.8, who: "林夏", text: "原来有些信，寄不到，也烧不掉。" },
      ],
    },
  },
};
