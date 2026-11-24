(function () {
  "use strict";
  const names = {
    balance: { label: "拥有金额", example: "¥1,000", color: "#ffffff", offset: 0 },
    gain: { label: "增加金额", example: "+900", color: "#83db96", offset: -8 },
    loss: { label: "减少金额", example: "−900", color: "#ff927c", offset: 8 },
  };
  const fonts = { sans: "system-ui, sans-serif", mono: "Consolas, monospace", serif: "serif" };
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function line(wallet, key) {
    const base = names[key];
    const position = wallet.position || "bottom-right";
    return {
      x: wallet.x ?? (position.endsWith("left") ? 4 : 96),
      y: clamp(wallet.y ?? (position.startsWith("top") ? 4 : 96), 8, 92) + base.offset,
      font: "sans",
      fontSize: wallet.fontSize ?? 18,
      text: key === "balance" ? wallet.text || base.color : base.color,
      ...wallet.lines?.[key],
    };
  }

  function paint(element, wallet, key, scale = 1) {
    const style = line(wallet, key);
    const x = clamp(style.x, 0, 100);
    const y = clamp(style.y, 0, 100);
    element.style.left = x + "%";
    element.style.top = y + "%";
    element.style.transform = "translate(-" + x + "%, -" + y + "%)";
    element.style.color = style.text;
    element.style.fontFamily = fonts[style.font] || fonts.sans;
    element.style.fontSize = style.fontSize * scale + "px";
    if (key === "balance") {
      element.style.backgroundColor = wallet.background || "#252526";
      element.style.borderColor = wallet.border || "#606060";
      element.style.borderRadius = Number(wallet.radius ?? 8) * scale + "px";
    }
  }

  window.FMVWallet = { names, line, paint };
})();
