/**
 * Read the normalized Oracle schema back into the editor's project JSON shape.
 * This is the bridge used by /api/project and the local Demo.
 */
import "./db-env.mjs";
import oracledb from "oracledb";

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];

const cfg = {
  user: process.env.FMV_DB_USER || "fmv_editor",
  password: process.env.FMV_DB_PASSWORD,
  connectString: process.env.FMV_DB_CONNECT || "127.0.0.1:1521/FREEPDB1",
};

async function query(connection, sql, binds = {}) {
  const result = await connection.execute(sql, binds);
  return result.rows || [];
}

function parseDefault(value) {
  if (value == null) return null;
  if (value === "true") return true;
  if (value === "false") return false;
  const number = Number(value);
  return Number.isFinite(number) && String(number) === String(value).trim() ? number : value;
}

export async function loadProject(projectId) {
  const connection = await oracledb.getConnection(cfg);
  try {
    const projects = projectId
      ? await query(connection, "SELECT * FROM FMV_PROJECTS WHERE PROJECT_ID = :id", { id: projectId })
      : await query(connection, "SELECT * FROM FMV_PROJECTS ORDER BY UPDATED_AT DESC FETCH FIRST 1 ROWS ONLY");
    const row = projects[0];
    if (!row) return null;
    const id = row.PROJECT_ID;

    const settings = (await query(connection, "SELECT * FROM FMV_PROJECT_SETTINGS WHERE PROJECT_ID = :id", { id }))[0] || {};

    const fieldRows = await query(
      connection,
      "SELECT * FROM FMV_FIELDS WHERE PROJECT_ID = :id ORDER BY SORT_ORDER, FIELD_ID",
      { id }
    );
    const runtimeField = (id) => /^money_[a-f0-9]{29}$/.test(id) ? "money" :
      /^affp_[a-f0-9]{29}$/.test(id) ? "affection" : id;
    const chapterData = settings.CHAPTERS_JSON ? JSON.parse(settings.CHAPTERS_JSON) : {};
    const chapters = chapterData.chapters || [];
    if (!chapters.some((chapter) => chapter.id === "chapter_0")) chapters.unshift({ id: "chapter_0", title: "章节 0 · 测试", order: 0 });
    const optionRows = await query(
      connection,
      `SELECT O.* FROM FMV_FIELD_OPTIONS O
       JOIN FMV_FIELDS F ON F.FIELD_ID = O.FIELD_ID
       WHERE F.PROJECT_ID = :id ORDER BY O.SORT_ORDER`,
      { id }
    );
    const optionsByField = new Map();
    for (const option of optionRows) {
      if (!optionsByField.has(option.FIELD_ID)) optionsByField.set(option.FIELD_ID, []);
      optionsByField.get(option.FIELD_ID).push(option.OPTION_VALUE);
    }

    const conditionRows = await query(
      connection,
      "SELECT * FROM FMV_CONDITIONS WHERE PROJECT_ID = :id",
      { id }
    );
    const ruleRows = await query(
      connection,
      `SELECT R.*, F.FIELD_ID AS FIELD_CODE
       FROM FMV_CONDITION_RULES R
       JOIN FMV_FIELDS F ON F.FIELD_ID = R.FIELD_ID
       JOIN FMV_CONDITIONS C ON C.CONDITION_ID = R.CONDITION_ID
       WHERE C.PROJECT_ID = :id ORDER BY R.SORT_ORDER`,
      { id }
    );
    const conditions = new Map();
    for (const condition of conditionRows) {
      conditions.set(condition.CONDITION_ID, {
        mode: condition.CONDITION_MODE,
        name: condition.LABEL || undefined,
        rules: [],
      });
    }
    for (const rule of ruleRows) {
      const condition = conditions.get(rule.CONDITION_ID);
      if (condition) condition.rules.push({ field: runtimeField(rule.FIELD_CODE), op: rule.OPERATOR_CODE, value: parseDefault(rule.VALUE_TEXT) });
    }

    const assetRows = await query(
      connection,
      "SELECT * FROM FMV_ASSETS WHERE PROJECT_ID = :id ORDER BY CREATED_AT, ASSET_ID",
      { id }
    );
    const tagRows = await query(
      connection,
      `SELECT T.* FROM FMV_ASSET_TAGS T JOIN FMV_ASSETS A ON A.ASSET_ID = T.ASSET_ID
       WHERE A.PROJECT_ID = :id ORDER BY T.SORT_ORDER`,
      { id }
    );
    const tagsByAsset = new Map();
    for (const tag of tagRows) {
      if (!tagsByAsset.has(tag.ASSET_ID)) tagsByAsset.set(tag.ASSET_ID, []);
      tagsByAsset.get(tag.ASSET_ID).push(tag.TAG_TEXT);
    }

    const nodeRows = await query(
      connection,
      `SELECT N.*, M.CLIP_ASSET_ID, M.IN_POINT, M.OUT_POINT,
              L.POS_X, L.POS_Y, L.WIDTH, L.HEIGHT,
              G.CONDITION_ID AS LOGIC_CONDITION_ID, G.ON_FAIL, G.FALLBACK_NODE_ID,
              C.PROMPT_TEXT, C.TIMEOUT_SECONDS,
              C.LAYOUT_MODE, C.POS_X AS CHOICE_X, C.POS_Y AS CHOICE_Y,
              C.BUTTON_WIDTH, C.STYLE_IMAGE, C.TEXT_COLOR, C.FONT_SIZE, C.IMAGE_FIT
       FROM FMV_NODES N
       LEFT JOIN FMV_NODE_MEDIA M ON M.NODE_ID = N.NODE_ID
       LEFT JOIN FMV_NODE_LAYOUT L ON L.NODE_ID = N.NODE_ID
       LEFT JOIN FMV_NODE_LOGIC G ON G.NODE_ID = N.NODE_ID
       LEFT JOIN FMV_NODE_CHOICE C ON C.NODE_ID = N.NODE_ID
       WHERE N.PROJECT_ID = :id ORDER BY N.SORT_ORDER, N.NODE_ID`,
      { id }
    );

    const branchRows = await query(
      connection,
      `SELECT B.* FROM FMV_BRANCH_RETURNS B JOIN FMV_NODES N ON N.NODE_ID = B.NODE_ID
       WHERE N.PROJECT_ID = :id`,
      { id }
    );
    const branchTargets = new Map(branchRows.map((row) => [row.NODE_ID, row.TARGET_NODE_ID]));

    const choiceRows = await query(
      connection,
      `SELECT C.* FROM FMV_CHOICES C JOIN FMV_NODES N ON N.NODE_ID = C.NODE_ID
       WHERE N.PROJECT_ID = :id ORDER BY C.SORT_ORDER`,
      { id }
    );
    const effectRows = await query(
      connection,
      `SELECT E.*, F.FIELD_ID AS FIELD_CODE
       FROM FMV_CHOICE_EFFECTS E
       JOIN FMV_FIELDS F ON F.FIELD_ID = E.FIELD_ID
       JOIN FMV_CHOICES C ON C.CHOICE_ID = E.CHOICE_ID
       JOIN FMV_NODES N ON N.NODE_ID = C.NODE_ID
       WHERE N.PROJECT_ID = :id ORDER BY E.SORT_ORDER`,
      { id }
    );
    const effectsByChoice = new Map();
    for (const effect of effectRows) {
      if (!effectsByChoice.has(effect.CHOICE_ID)) effectsByChoice.set(effect.CHOICE_ID, []);
      effectsByChoice.get(effect.CHOICE_ID).push(effect);
    }

    const edgeRows = await query(
      connection,
      "SELECT * FROM FMV_EDGES WHERE PROJECT_ID = :id ORDER BY SORT_ORDER",
      { id }
    );

    const endingRows = await query(
      connection,
      "SELECT * FROM FMV_ENDINGS WHERE PROJECT_ID = :id ORDER BY SORT_ORDER",
      { id }
    );

    const nodeMap = new Map();
    const defaultOptionIndexes = new Map();
    const optionPositions = new Map();
    const choiceSettings = new Map();
    const optionTreeTitles = new Map();
    for (const node of nodeRows) {
      const interaction = node.INTERACTION_JSON ? JSON.parse(node.INTERACTION_JSON) : {};
      const current = {
        id: node.NODE_ID,
        type: node.NODE_TYPE,
        ...(node.MONEY_DELTA ? { moneyDelta: Number(node.MONEY_DELTA) } : {}),
        code: node.NODE_CODE || node.TITLE || node.NODE_ID,
        title: node.TITLE || "",
        chapter: chapterData.assignment?.[node.NODE_ID] || "chapter_0",
        x: Number(node.POS_X) || 0,
        y: Number(node.POS_Y) || 0,
        w: node.WIDTH == null ? undefined : Number(node.WIDTH),
        h: node.HEIGHT == null ? undefined : Number(node.HEIGHT),
        clipId: node.CLIP_ASSET_ID || null,
        in: Number(node.IN_POINT) || 0,
        out: Number(node.OUT_POINT) || 0,
        status: "draft",
        next: null,
        trueNext: null,
        falseNext: null,
        cases: [],
        defaultNext: null,
        nextCondition: null,
        condition: node.LOGIC_CONDITION_ID ? conditions.get(node.LOGIC_CONDITION_ID) || null : null,
        choice: null,
        returnTo: branchTargets.get(node.NODE_ID) || null,
      };
      if (typeof interaction.treeTitle === "string") current.treeTitle = interaction.treeTitle;
      if (Array.isArray(interaction.journalEvents)) current.journalEvents = interaction.journalEvents;
      if (Array.isArray(interaction.affectionEvents)) current.affectionEvents = interaction.affectionEvents;
      if (node.NODE_TYPE === "qte") current.qte = interaction.qte || {};
      if (node.NODE_TYPE === "choice") {
        defaultOptionIndexes.set(node.NODE_ID, interaction.defaultOptionIndex);
        optionPositions.set(node.NODE_ID, interaction.optionPositions);
        if (interaction.choiceSettings && typeof interaction.choiceSettings === "object") {
          choiceSettings.set(node.NODE_ID, interaction.choiceSettings);
        }
        optionTreeTitles.set(node.NODE_ID, interaction.optionTreeTitles);
        current.choice = {
          prompt: node.PROMPT_TEXT || "",
          timeout: Number(node.TIMEOUT_SECONDS) || 0,
          ...(typeof interaction.timeoutNext === "string" ? { timeoutNext: interaction.timeoutNext } : {}),
          ...(typeof interaction.timerEnabled === "boolean" ? { timerEnabled: interaction.timerEnabled } : {}),
          ...(interaction.timerTrack ? { timerTrack: interaction.timerTrack } : {}),
          ...(interaction.timerFill ? { timerFill: interaction.timerFill } : {}),
          ...(interaction.sound ? { sound: interaction.sound } : {}),
          ...(typeof interaction.music === "string" ? { music: interaction.music } : {}),
          ...(Number.isFinite(interaction.musicVolume) ? { musicVolume: interaction.musicVolume } : {}),
          ...(Number.isFinite(interaction.zoom) ? { zoom: interaction.zoom } : {}),
          ...Object.fromEntries(["timerX", "timerY", "timerWidth", "timerHeight", "fadeIn", "fadeOut"]
            .filter((key) => Number.isFinite(interaction[key])).map((key) => [key, interaction[key]])),
          options: [],
          style: {
            layout: ["bottom", "top", "center", "custom"].includes(node.LAYOUT_MODE) ? node.LAYOUT_MODE : "bottom",
            x: node.CHOICE_X == null ? 50 : Number(node.CHOICE_X),
            y: node.CHOICE_Y == null ? 82 : Number(node.CHOICE_Y),
            width: node.BUTTON_WIDTH == null ? 780 : Number(node.BUTTON_WIDTH),
            textColor: node.TEXT_COLOR || "",
            fontSize: Number(node.FONT_SIZE) || 0,
            image: node.STYLE_IMAGE || "",
            imageFit: node.IMAGE_FIT === "contain" ? "contain" : "stretch",
          },
        };
      }
      nodeMap.set(node.NODE_ID, current);
    }

    for (const edge of edgeRows) {
      const node = nodeMap.get(edge.FROM_NODE_ID);
      if (!node) continue;
      const condition = edge.CONDITION_ID ? conditions.get(edge.CONDITION_ID) || null : null;
      if (edge.FROM_PORT === "out") {
        node.next = edge.TO_NODE_ID;
        node.nextCondition = condition;
      } else if (edge.FROM_PORT === "choice-timeout" && node.choice) {
        node.choice.timeoutNext = edge.TO_NODE_ID;
      } else if (edge.FROM_PORT === "true") {
        node.trueNext = edge.TO_NODE_ID;
        if (condition) node.condition = condition;
      } else if (edge.FROM_PORT === "false") {
        node.falseNext = edge.TO_NODE_ID;
      } else if (edge.FROM_PORT === "default") {
        node.defaultNext = edge.TO_NODE_ID;
      } else if (edge.FROM_PORT.startsWith("case:")) {
        node.cases.push({
          id: edge.FROM_PORT.slice(5),
          label: edge.EDGE_LABEL || "",
          next: edge.TO_NODE_ID,
          condition,
        });
      }
    }

    for (const choice of choiceRows) {
      const node = nodeMap.get(choice.NODE_ID);
      if (!node) continue;
      if (!node.choice) node.choice = { prompt: "", timeout: 0, options: [] };
      const effects = effectsByChoice.get(choice.CHOICE_ID) || [];
      const add = {};
      const set = {};
      for (const effect of effects) {
        if (effect.EFFECT_TYPE === "add") add[runtimeField(effect.FIELD_CODE)] = parseDefault(effect.VALUE_TEXT);
        else set[runtimeField(effect.FIELD_CODE)] = parseDefault(effect.VALUE_TEXT);
      }
      node.choice.options.push({
        id: choice.CHOICE_ID,
        ...(optionPositions.get(node.id)?.[node.choice.options.length] ? { position: optionPositions.get(node.id)[node.choice.options.length] } : {}),
        text: choice.CHOICE_TEXT,
        treeTitle: optionTreeTitles.get(node.id)?.[node.choice.options.length] || "",
        hint: choice.HINT_TEXT || "",
        target: choice.TARGET_NODE_ID,
        add,
        set,
        condition: choice.CONDITION_ID ? conditions.get(choice.CONDITION_ID) || null : null,
      });
    }

    for (const node of nodeMap.values()) {
      if (!node.choice) continue;
      const defaultOption = node.choice.options[defaultOptionIndexes.get(node.id)];
      if (defaultOption) node.choice.defaultOptionId = defaultOption.id;
      const saved = choiceSettings.get(node.id);
      if (saved) node.choice = { ...node.choice, ...saved, options: Array.isArray(saved.options) ? saved.options : node.choice.options };
    }

    return {
      meta: {
        id,
        title: row.TITLE,
        subtitle: row.SUBTITLE || "",
        version: row.PROJECT_VERSION || "0.1.0",
        updatedAt: row.UPDATED_AT ? new Date(row.UPDATED_AT).toISOString() : new Date().toISOString(),
        schemaVersion: Number(row.SCHEMA_VERSION) || 1,
        ...(chapterData.chapterOneRestored ? { chapterOneRestored: true } : {}),
        settings: {
          entry: settings.ENTRY_NODE_ID || "",
          resolution: settings.RESOLUTION || "1920 × 1080",
          fps: Number(settings.FPS) || 24,
          aspect: settings.ASPECT || "16:9",
          ...(settings.GAMEPLAY_DEMO_JSON ? { gameplayDemo: JSON.parse(settings.GAMEPLAY_DEMO_JSON) } : {}),
          ...(settings.WALLET_JSON ? { wallet: JSON.parse(settings.WALLET_JSON) } : {}),
          ...(settings.JOURNAL_STYLE_JSON ? { journalAppearance: JSON.parse(settings.JOURNAL_STYLE_JSON) } : {}),
          ...(settings.DETACHED_EVENTS_JSON ? { detachedEvents: JSON.parse(settings.DETACHED_EVENTS_JSON) } : {}),
          ...(settings.BUTTON_LAYOUT_JSON ? { buttonLayout: JSON.parse(settings.BUTTON_LAYOUT_JSON) } : {}),
        },
      },
      chapters,
      fields: fieldRows.filter((field) => runtimeField(field.FIELD_ID) === field.FIELD_ID).map((field) => ({
        id: field.FIELD_ID,
        label: field.LABEL,
        type: field.FIELD_TYPE,
        default: parseDefault(field.DEFAULT_VALUE),
        options: optionsByField.get(field.FIELD_ID) || [],
      })),
      assets: assetRows.map((asset) => ({
        id: asset.ASSET_ID,
        type: asset.ASSET_TYPE,
        name: asset.NAME,
        fileName: asset.FILE_NAME || undefined,
        file: asset.STORAGE_URI || undefined,
        poster: asset.POSTER_URI || undefined,
        duration: Number(asset.DURATION) || 0,
        width: asset.WIDTH == null ? undefined : Number(asset.WIDTH),
        height: asset.HEIGHT == null ? undefined : Number(asset.HEIGHT),
        fps: asset.FPS == null ? undefined : Number(asset.FPS),
        status: asset.ASSET_STATUS,
        version: asset.ASSET_VERSION || "",
        tags: tagsByAsset.get(asset.ASSET_ID) || [],
        note: asset.NOTE_TEXT || "",
        local: Number(asset.IS_LOCAL) === 1,
        size: asset.SIZE_BYTES == null ? undefined : Number(asset.SIZE_BYTES),
      })),
      endings: endingRows.map((ending) => ({
        id: ending.ENDING_ID,
        title: ending.TITLE,
        rank: ending.ENDING_RANK || "",
        desc: ending.DESCRIPTION || "",
        image: ending.IMAGE_URI || null,
        node: ending.NODE_ID || null,
      })),
      nodes: Array.from(nodeMap.values()),
      variables: [],
    };
  } finally {
    await connection.close();
  }
}

export async function listProjects() {
  const connection = await oracledb.getConnection(cfg);
  try {
    return await query(
      connection,
      "SELECT PROJECT_ID, TITLE, SUBTITLE, UPDATED_AT, REVISION FROM FMV_PROJECTS ORDER BY UPDATED_AT DESC"
    );
  } finally {
    await connection.close();
  }
}
