import {openEffectDialog, addRange, addCheckbox, addSelect} from "../../lib/effect-dialog.js";
import {parseColor, interpolateColor} from "../../lib/pixels.js";

// Precompute a 256-entry RGBA lookup table once per render pass so the pixel
// loop doesn't sort stops, parse colors, or interpolate per pixel.
function buildGradientLut(stops) {
    const lut = new Uint8ClampedArray(256 * 4);
    const ordered = [...stops]
        .sort((left, right) => left.position - right.position)
        .map(stop => ({
            position: stop.position,
            rgba: parseColor(stop.color)
        }));

    if (ordered.length === 0) {
        return lut;
    }

    let seg = 0;
    for (let i = 0; i < 256; i++) {
        const pos = i / 255;
        let rgba;

        if (pos <= ordered[0].position) {
            rgba = ordered[0].rgba;
        } else {
            // Advance segment pointer monotonically across sorted stops.
            while (seg < ordered.length - 2 && pos > ordered[seg + 1].position) {
                seg++;
            }
            const left = ordered[seg];
            const right = ordered[seg + 1];
            if (!right || pos >= right.position) {
                rgba = (right ?? left).rgba;
            } else {
                const span = right.position - left.position;
                const t = span <= 0 ? 1 : (pos - left.position) / span;
                rgba = interpolateColor(left.rgba, right.rgba, t);
            }
        }

        const out = i * 4;
        lut[out] = rgba[0];
        lut[out + 1] = rgba[1];
        lut[out + 2] = rgba[2];
        lut[out + 3] = rgba[3];
    }

    return lut;
}

// Extract the selected channel (0..255 scale) without allocating objects per pixel.
function sampleChannel(r, g, b, a, channel) {
    switch (channel) {
        case "r": return r;
        case "g": return g;
        case "b": return b;
        case "a": return a;
        case "v": return Math.max(r, g, b);
        case "c": return Math.max(r, g, b) - r;
        case "m": return Math.max(r, g, b) - g;
        case "y": return Math.max(r, g, b) - b;
        case "k": return 255 - Math.max(r, g, b);
        case "s": {
            const max = Math.max(r, g, b);
            if (max === 0) return 0;
            const min = Math.min(r, g, b);
            return (255 * (max - min)) / max;
        }
        case "h": {
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const delta = max - min;
            if (delta === 0) return 0;
            const hue = max === r
                ? (g - b) / delta
                : max === g
                    ? 2 + (b - r) / delta
                    : 4 + (r - g) / delta;
            return ((hue / 6 + 1) % 1) * 255;
        }
        case "l":
        default:
            return r * 0.299 + g * 0.587 + b * 0.114;
    }
}

function configure(context) {
    return openEffectDialog(context, ({values, content, requestPreview}) => {
        values.stops ||= [
            {position: 0, color: "#000000"},
            {position: 1, color: "#ffffff"}
        ];
        values.channel ||= "l";
        values.offset ??= 0;
        values.wrap ??= true;
        values.preserveAlpha ??= false;

        const bar = document.createElement("div");
        bar.style.cssText = "height:42px;border:1px solid var(--border, #555);margin-bottom:8px";
        content.appendChild(bar);

        const list = document.createElement("div");
        list.style.cssText = "display:flex;flex-direction:column;gap:5px;margin-bottom:6px";
        content.appendChild(list);

        const paintBar = () => {
            const sorted = [...values.stops].sort((a, b) => a.position - b.position);
            bar.style.background = `linear-gradient(to right, ${sorted
                .map(s => `${s.color} ${Math.round(s.position * 100)}%`)
                .join(", ")})`;
        };

        const renderRows = () => {
            paintBar();
            list.replaceChildren();
            const sorted = [...values.stops].sort((a, b) => a.position - b.position);

            sorted.forEach(stop => {
                const row = document.createElement("div");
                row.style.cssText = "display:grid;grid-template-columns:1fr 64px 28px;gap:6px;align-items:center";

                // Keep a hidden native color input so the swatch button can be full-width.
                const hiddenPicker = document.createElement("input");
                hiddenPicker.type = "color";
                hiddenPicker.tabIndex = -1;
                hiddenPicker.value = stop.color;
                hiddenPicker.style.cssText = "position:absolute;opacity:0;pointer-events:none;width:0;height:0";

                const swatchBtn = document.createElement("button");
                swatchBtn.type = "button";
                swatchBtn.style.cssText = `width:100%;height:26px;padding:0;border:1px solid var(--border, #666);background:${stop.color};cursor:pointer`;
                swatchBtn.onclick = () => hiddenPicker.click();

                // Update swatch and bar live without rebuilding rows while dragging.
                hiddenPicker.oninput = () => {
                    stop.color = hiddenPicker.value;
                    swatchBtn.style.background = stop.color;
                    paintBar();
                    requestPreview(false);
                };

                const posInput = document.createElement("input");
                posInput.type = "number";
                posInput.min = 0;
                posInput.max = 100;
                posInput.value = Math.round(stop.position * 100);
                posInput.style.cssText = "height:26px;text-align:right;padding:0 6px";
                posInput.onchange = () => {
                    stop.position = Math.max(0, Math.min(1, Number(posInput.value) / 100));
                    renderRows();
                    requestPreview(true);
                };

                const removeBtn = document.createElement("button");
                removeBtn.type = "button";
                removeBtn.textContent = "−";
                removeBtn.style.cssText = "width:28px;height:26px;padding:0";
                removeBtn.disabled = values.stops.length <= 2;
                removeBtn.onclick = () => {
                    const idx = values.stops.indexOf(stop);
                    if (idx !== -1) {
                        values.stops.splice(idx, 1);
                    }
                    renderRows();
                    requestPreview(true);
                };

                row.append(swatchBtn, hiddenPicker, posInput, removeBtn);
                list.appendChild(row);
            });
        };

        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.textContent = "Add color stop";
        addBtn.style.cssText = "width:100%;height:28px;margin-bottom:10px";
        addBtn.onclick = () => {
            values.stops.push({position: 0.5, color: "#808080"});
            renderRows();
            requestPreview(true);
        };
        content.appendChild(addBtn);

        addSelect(content, values, "channel", "Input channel", [
            ["l", "Luminosity"], ["r", "Red"], ["g", "Green"], ["b", "Blue"],
            ["a", "Alpha"], ["h", "Hue"], ["s", "Saturation"], ["v", "Value"],
            ["c", "Cyan"], ["m", "Magenta"], ["y", "Yellow"], ["k", "Black"]
        ], () => requestPreview(true));
        addRange(content, values, "offset", "Offset", -255, 255, 1, requestPreview);
        addCheckbox(content, values, "wrap", "Wrap offset", requestPreview);
        addCheckbox(content, values, "preserveAlpha", "Preserve alpha", requestPreview);

        renderRows();
    });
}

paintDotJs.registerPlugin({
    effects: [{
        id: "gradient-mapping",
        name: "Gradient Mapping",
        menu: "Adjustments",
        category: "",
        icon: paintDotJs.asset("icon.png"),
        controls: [],
        configure,
        render({source, destination, values}) {
            // Build LUT and hoist options once before iterating over pixels.
            const lut = buildGradientLut(values.stops);
            const channel = values.channel || "l";
            const offset = values.offset ?? 0;
            const wrap = Boolean(values.wrap);
            const preserveAlpha = Boolean(values.preserveAlpha);

            for (let i = 0; i < source.length; i += 4) {
                const r = source[i];
                const g = source[i + 1];
                const b = source[i + 2];
                const a = source[i + 3];

                const shifted = sampleChannel(r, g, b, a, channel) + offset;
                const bucket = wrap
                    ? Math.min(255, Math.round(((shifted % 256) + 256) % 256))
                    : shifted <= 0
                        ? 0
                        : shifted >= 255
                            ? 255
                            : Math.round(shifted);

                const idx = bucket * 4;
                destination[i] = lut[idx];
                destination[i + 1] = lut[idx + 1];
                destination[i + 2] = lut[idx + 2];
                destination[i + 3] = preserveAlpha ? a : lut[idx + 3];
            }
        }
    }]
});
