(function () {
  "use strict";

  // Distances are in screen-width units, so the ellipse rotates in physical space.
  const aspect = 19.5 / 9;
  const pivot = { x: .90, y: .91 };
  const pivotDistance = .37;
  const axis = { x: -.58, y: -Math.sqrt(1 - .58 ** 2) };
  const profiles = { adult: .93, conservative: .81 };

  function classify(x, y, hand = "right", profile = "conservative") {
    if (hand === "left") x = 1 - x;
    if (x <= .04 || x >= .96 || y >= .93 || y < 0) return 0;
    const dx = x - pivot.x - axis.x * pivotDistance;
    const dy = (y - pivot.y) * aspect - axis.y * pivotDistance;
    const along = dx * axis.x + dy * axis.y;
    const across = dy * axis.x - dx * axis.y;
    const scale = profiles[profile] || profiles.conservative;
    if ((along / (.355 * scale)) ** 2 + (across / (.245 * scale)) ** 2 <= 1) return 2;
    if ((along / (.49 * scale)) ** 2 + (across / (.355 * scale)) ** 2 <= 1) return 1;
    return 0;
  }

  function draw(canvas, hand, profile) {
    const width = 180;
    const height = Math.round(width * aspect);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    const colors = [[203, 73, 92, 75], [238, 175, 62, 100], [39, 189, 129, 112]];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const zone = classify((x + .5) / width, (y + .5) / height, hand, profile);
        image.data.set(colors[zone], 4 * (y * width + x));
      }
    }
    context.putImageData(image, 0, 0);
    context.beginPath();
    context.arc((hand === "left" ? 1 - pivot.x : pivot.x) * width, pivot.y * height, 4, 0, 2 * Math.PI);
    context.fillStyle = "#fff";
    context.fill();
    context.lineWidth = 1.5;
    context.strokeStyle = "#242424";
    context.stroke();
  }

  window.FMVThumbZones = { classify, draw };
})();
