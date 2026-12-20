// The instruction is one sentence. Its subject is typed in the main box; the rest comes from the variables
// chosen under it, each with a single wording, so one choice always sends the same clause.
export type Finish = "" | "matte" | "satin" | "glossy" | "wet";
export type Wear = "" | "keep" | "remove" | "add";
export type Dirt = "dust" | "mud" | "oil" | "water" | "moss" | "mold";
export type Style = "" | "painted" | "cartoon";
export type Layout = "" | "keep" | "custom";

export interface PromptVars {
  color: string;
  finish: Finish;
  wear: Wear;
  dirt: Dirt[];
  layout: Layout;
  layoutText: string;
  style: Style;
}

// What the form held when an unstarted project was saved, so it reopens the way it was left.
export interface PromptForm {
  text: string;
  vars: PromptVars;
}

export const noVars: PromptVars = { color: "", finish: "", wear: "", dirt: [], layout: "", layoutText: "", style: "" };

export const finishOptions: { id: Finish; label: string }[] = [
  { id: "", label: "不指定" }, { id: "matte", label: "哑光" }, { id: "satin", label: "缎面" },
  { id: "glossy", label: "高度光亮" }, { id: "wet", label: "湿润" },
];
export const wearOptions: { id: Wear; label: string }[] = [
  { id: "", label: "不指定" }, { id: "keep", label: "保持原样" }, { id: "remove", label: "去掉（翻新）" }, { id: "add", label: "加重（做旧）" },
];
export const dirtOptions: { id: Dirt; label: string }[] = [
  { id: "dust", label: "灰尘" }, { id: "mud", label: "泥点" }, { id: "oil", label: "油污" },
  { id: "water", label: "水渍" }, { id: "moss", label: "青苔" }, { id: "mold", label: "霉斑" },
];
export const layoutOptions: { id: Layout; label: string }[] = [
  { id: "", label: "不指定" }, { id: "keep", label: "保持不变" }, { id: "custom", label: "自定义" },
];
export const styleOptions: { id: Style; label: string }[] = [
  { id: "", label: "不指定" }, { id: "painted", label: "手绘" }, { id: "cartoon", label: "卡通" },
];

const finishWords: Record<Exclude<Finish, "">, string> = {
  matte: "表面哑光", satin: "表面缎面", glossy: "表面高度光亮", wet: "表面湿润，带水光",
};
const wearWords: Record<Exclude<Wear, "">, string> = {
  keep: "保留原有的磨损和风化", remove: "去掉磨损和污渍，表面干净如新", add: "加重磨损，出现裂纹、缺角和剥落",
};
const dirtWords: Record<Dirt, string> = {
  dust: "落满灰尘", mud: "溅有泥点", oil: "有油污，颜色变深、表面发亮", water: "留有水渍", moss: "缝隙和角落长出青苔", mold: "有霉斑",
};
const styleWords: Record<Exclude<Style, "">, string> = { painted: "手绘风格", cartoon: "手绘卡通风格，色块明快，带描边" };
const layoutKeep = "排布、纹理比例和接缝的位置与宽度保持不变";

// A name on its own ("赤陶砖") says what the texture should become. Anything with a doing-word in it is left as typed.
const saysHow = /改|变|换|做|染|涂|成|让|使|给|加|去|清|长|出|移|删|覆|泼|溅|落|留|保持|保留/;

const clean = (value: string) => value.trim().replace(/[。．.，,;；]+$/, "");

export function composePrompt(text: string, vars: PromptVars): string {
  const subject = clean(text);
  const color = clean(vars.color);
  const layoutText = clean(vars.layoutText);
  const clauses = [
    color && `颜色改为${color}`,
    vars.style && styleWords[vars.style],
    vars.finish && finishWords[vars.finish],
    vars.wear && wearWords[vars.wear],
    vars.dirt.length && dirtOptions.filter(option => vars.dirt.includes(option.id)).map(option => dirtWords[option.id]).join("，"),
    vars.layout === "keep" ? layoutKeep : vars.layout === "custom" && layoutText ? `排布和尺度：${layoutText}` : "",
  ].filter(Boolean);
  // Nothing typed and nothing chosen is no instruction at all, so the project cannot start by accident.
  if (!subject && !clauses.length) return "";
  return [
    subject ? (saysHow.test(subject) ? subject : `把这张贴图的材质改成${subject}`) : "材质保持不变",
    ...clauses,
  ].join("，");
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | "" => (allowed as readonly string[]).includes(value as string) ? value as T : "";

// The saved form as the form shows it again. Unknown values fall back to "not chosen".
export function readForm(saved: PromptForm | null | undefined, prompt: string): PromptForm {
  const vars = saved?.vars;
  return {
    text: typeof saved?.text === "string" ? saved.text : prompt,
    vars: {
      color: typeof vars?.color === "string" ? vars.color : "",
      finish: oneOf(vars?.finish, ["matte", "satin", "glossy", "wet"]),
      wear: oneOf(vars?.wear, ["keep", "remove", "add"]),
      dirt: Array.isArray(vars?.dirt) ? vars.dirt.filter((id): id is Dirt => (["dust", "mud", "oil", "water", "moss", "mold"] as string[]).includes(id)) : [],
      layout: oneOf(vars?.layout, ["keep", "custom"]),
      layoutText: typeof vars?.layoutText === "string" ? vars.layoutText : "",
      style: oneOf(vars?.style, ["painted", "cartoon"]),
    },
  };
}
