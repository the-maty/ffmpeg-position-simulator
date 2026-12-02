const bg = document.getElementById("bg");
const video = document.getElementById("previewVideo");
const sel = document.getElementById("selection");
const stage = document.getElementById("stageWrapper");
const fileStatus = document.getElementById("fileStatus");
let videoUrl = null;
let interaction = null;
let selectedFileName = "";
let resolutionEditedDuringLoad = false;
let loadingVideoMetadata = false;
let encryptedOutput = null;
let encryptionRequest = 0;

function encryptionInputs() {
    return JSON.stringify([fileName("outputName", "outputExt"),
        document.getElementById("filenamePassword").value, fileName("videoName", "videoExt")]);
}

document.getElementById("encryptNameBtn").addEventListener("click", async () => {
    const request = ++encryptionRequest;
    const inputs = encryptionInputs();
    const [name, password, source] = JSON.parse(inputs);
    const status = document.getElementById("encryptionStatus");
    document.getElementById("encryptFilename").checked = true;
    encryptedOutput = null;
    generateCommand();
    status.textContent = "Šifruji název…";
    try {
        const encrypted = await encryptOutputFilename(name, password, source);
        if (request !== encryptionRequest || inputs !== encryptionInputs()) return;
        encryptedOutput = { inputs, name: encrypted };
        generateCommand();
    } catch (error) {
        if (request === encryptionRequest && inputs === encryptionInputs()) status.textContent = error.message;
    }
});

let decryptionRequest = 0;
document.getElementById("decryptNameBtn").addEventListener("click", async () => {
    const request = ++decryptionRequest;
    const name = document.getElementById("encryptedFilename").value.trim();
    const password = document.getElementById("filenamePassword").value;
    const status = document.getElementById("decryptionStatus");
    status.textContent = "Obnovuji název…";
    try {
        const original = await decryptOutputFilename(name, password);
        if (request === decryptionRequest) status.textContent = original;
    } catch (error) {
        if (request === decryptionRequest) status.textContent = error.message;
    }
});
for (const id of ["filenamePassword", "encryptedFilename"]) {
    document.getElementById(id).addEventListener("input", () => {
        ++decryptionRequest;
        document.getElementById("decryptionStatus").textContent = "";
    });
}

function setValueSource(id, state, message) {
    const label = document.getElementById(id);
    label.setAttribute("data-state", state);
    label.textContent = message;
}

// Výběr je uložen jako podíl celého snímku, nezávisle na velikosti náhledu.
const selection = { x: 0.1, y: 0.1, w: 0.2, h: 0.15 };
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function drawSelection() {
    for (const [property, value] of Object.entries({
        left: selection.x, top: selection.y, width: selection.w, height: selection.h
    })) sel.style[property] = `${value * 100}%`;
}

const resizer = document.createElement("div");
resizer.className = "resizer";
resizer.setAttribute("aria-label", "Změnit velikost výběru");
sel.appendChild(resizer);
drawSelection();

sel.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    interaction = { resize: event.target === resizer, startX: event.clientX,
        startY: event.clientY, ...selection };
    sel.setPointerCapture(event.pointerId);
});
sel.addEventListener("pointermove", event => {
    if (!interaction) return;
    const rect = stage.getBoundingClientRect();
    const dx = (event.clientX - interaction.startX) / rect.width;
    const dy = (event.clientY - interaction.startY) / rect.height;
    if (interaction.resize) {
        selection.w = clamp(interaction.w + dx, Math.min(20 / rect.width, 1 - selection.x), 1 - selection.x);
        selection.h = clamp(interaction.h + dy, Math.min(20 / rect.height, 1 - selection.y), 1 - selection.y);
    } else {
        selection.x = clamp(interaction.x + dx, 0, 1 - selection.w);
        selection.y = clamp(interaction.y + dy, 0, 1 - selection.h);
    }
    drawSelection();
    generateCommand();
});
sel.addEventListener("pointerup", () => { interaction = null; });
sel.addEventListener("pointercancel", () => { interaction = null; });

function normalizedOutputName(baseName) {
    const name = baseName.normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return `${name || "video"}_blurred`;
}

document.getElementById("videoFile").addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = URL.createObjectURL(file);
    selectedFileName = file.name;
    loadingVideoMetadata = true;
    resolutionEditedDuringLoad = false;
    setValueSource("resolutionSource", "pending", "Zjišťuji rozlišení…");
    const match = file.name.match(/^(.*)(\.[^.]+)$/);
    const ext = match ? match[2].toLowerCase() : "";
    const extSelect = document.getElementById("videoExt");
    if (!Array.from(extSelect.options).some(option => option.value === ext)) {
        extSelect.add(new Option(ext || "bez přípony", ext));
    }
    extSelect.value = ext;
    const baseName = match ? match[1] : file.name;
    document.getElementById("videoName").value = baseName;
    document.getElementById("outputName").value = normalizedOutputName(baseName);
    document.getElementById("outputExt").value = ext === ".mp4" ? ".mp4" : ".mkv";
    setValueSource("inputSource", "auto", "✓ Načteno z vybraného souboru");
    setValueSource("outputSource", "auto", "✓ Normalizovaný název bez diakritiky, s podtržítky a _blurred");
    bg.hidden = false;
    video.hidden = true;
    fileStatus.textContent = `Vybráno: ${file.name}. Zjišťuji rozlišení a načítám náhled…`;
    video.src = videoUrl;
    video.load();
    generateCommand();
});
video.addEventListener("loadedmetadata", () => {
    loadingVideoMetadata = false;
    if (!video.videoWidth || !video.videoHeight) {
        if (!resolutionEditedDuringLoad) setValueSource("resolutionSource", "pending", "Rozlišení se nepodařilo zjistit");
        fileStatus.textContent = `Vybráno: ${selectedFileName}. Rozlišení se nepodařilo zjistit; zadejte ho ručně.`;
        return;
    }
    if (!resolutionEditedDuringLoad) {
        document.getElementById("videoWidth").value = video.videoWidth;
        document.getElementById("videoHeight").value = video.videoHeight;
        setValueSource("resolutionSource", "auto", "✓ Zjištěno z videa");
    }
    bg.hidden = true;
    video.hidden = false;
    fileStatus.textContent = `Vybráno: ${selectedFileName} · Rozlišení: ${video.videoWidth} × ${video.videoHeight} px. Video zůstává v prohlížeči.`;
    generateCommand();
});
video.addEventListener("error", () => {
    loadingVideoMetadata = false;
    if (!resolutionEditedDuringLoad) setValueSource("resolutionSource", "pending", "Rozlišení se nepodařilo zjistit");
    bg.hidden = false;
    video.hidden = true;
    fileStatus.textContent = `Vybráno: ${selectedFileName}. Prohlížeč tento formát nebo kodek neumí načíst, proto nemůže zobrazit náhled ani zjistit rozlišení. Zadejte rozlišení ručně nebo zkuste podporované video. Soubor se nikam nenahrává.`;
});

// Jednoduché uvozovky chrání i mezery a speciální znaky v názvech v POSIX shellu.
function shellQuote(value) {
    return "'" + value.replace(/'/g, "'\\''") + "'";
}
function fileName(inputId, extId) {
    const name = document.getElementById(inputId).value.trim();
    const ext = document.getElementById(extId).value;
    return (name.toLowerCase().endsWith(ext.toLowerCase()) ? name : name + ext);
}

// CSS používá gaussovské rozostření; přepočet přibližuje jeden průchod boxblur.
function updateBlurPreview() {
    const videoW = Number(document.getElementById("videoWidth").value);
    const videoH = Number(document.getElementById("videoHeight").value);
    const requested = Number(document.getElementById("blurRadius").value);
    if (!(videoW >= 2 && videoH >= 2 && Number.isFinite(requested))) {
        sel.style.setProperty("--preview-blur", "0px");
        return;
    }
    const x = Math.min(Math.floor(selection.x * videoW / 2) * 2, Math.floor((videoW - 2) / 2) * 2);
    const y = Math.min(Math.floor(selection.y * videoH / 2) * 2, Math.floor((videoH - 2) / 2) * 2);
    const right = Math.min(Math.ceil((selection.x + selection.w) * videoW / 2) * 2, Math.floor(videoW / 2) * 2);
    const bottom = Math.min(Math.ceil((selection.y + selection.h) * videoH / 2) * 2, Math.floor(videoH / 2) * 2);
    const minDimension = Math.min(Math.max(2, right - x), Math.max(2, bottom - y));
    const limit = Math.max(0, Math.floor((Math.floor(minDimension / 2) - 1) / 2));
    const radius = clamp(Math.floor(requested), 0, limit);
    const scale = stage.getBoundingClientRect().width / videoW;
    sel.style.setProperty("--preview-blur", `${radius * scale / Math.sqrt(3)}px`);
}

function generateCommand() {
    const videoW = Number(document.getElementById("videoWidth").value);
    const videoH = Number(document.getElementById("videoHeight").value);
    const output = document.getElementById("output");
    const videoName = fileName("videoName", "videoExt");
    let outputName = fileName("outputName", "outputExt");
    const encrypt = document.getElementById("encryptFilename").checked;
    const encryptionStatus = document.getElementById("encryptionStatus");
    if (encryptedOutput && encryptedOutput.inputs !== encryptionInputs()) encryptedOutput = null;
    if (encrypt) {
        if (!encryptedOutput) {
            output.value = "Zadejte heslo a klikněte na Zašifrovat název.";
            encryptionStatus.textContent = "Název zatím není zašifrovaný. Po změně hesla nebo názvů jej zašifrujte znovu.";
            return;
        }
        outputName = encryptedOutput.name;
        encryptionStatus.textContent = `Výsledný název: ${outputName}`;
    } else {
        encryptionStatus.textContent = "Šifrování názvu je vypnuté.";
    }
    if (!Number.isInteger(videoW) || !Number.isInteger(videoH) || videoW < 2 || videoH < 2) {
        output.value = "Zadejte platné rozlišení alespoň 2 × 2 pixely.";
        return;
    }
    stage.style.aspectRatio = `${videoW} / ${videoH}`;
    stage.style.width = `min(100%, ${500 * videoW / videoH}px)`;
    updateBlurPreview();

    // FFmpeg dosadí rozměry skutečně dekódovaného snímku, ne rozměry displeje
    // ani rozměry náhledu, které mohou zohledňovat poměr stran pixelů.
    const fraction = value => Number(clamp(value, 0, 1).toFixed(10));
    const start = (size, value) => `min(floor(${size}*${fraction(value)}/2)*2\\,floor((${size}-2)/2)*2)`;
    const extent = (size, origin, length) =>
        `max(2\\,min(ceil(${size}*${fraction(origin + length)}/2)*2\\,floor(${size}/2)*2)-${start(size, origin)})`;
    const x = start("iw", selection.x);
    const y = start("ih", selection.y);
    const w = extent("iw", selection.x, selection.w);
    const h = extent("ih", selection.y, selection.h);
    const overlayX = start("main_w", selection.x);
    const overlayY = start("main_h", selection.y);
    const requestedRadius = Number(document.getElementById("blurRadius").value);
    const radius = Number.isFinite(requestedRadius) ? Math.max(0, Math.floor(requestedRadius)) : 0;
    const mode = document.getElementById("bitrateMode").value;
    document.getElementById("manualBitrate").hidden = mode !== "manual";
    setValueSource("bitrateSource", mode === "manual" ? "manual" : "pending", mode === "manual"
        ? "BPS zadáváš ručně."
        : "BPS se zjistí až při spuštění příkazu v terminálu.");
    const rawBitrate = document.getElementById("targetBitrate").value.trim();
    if (mode === "manual" && (!/^[0-9]+$/.test(rawBitrate) || Number(rawBitrate) < 2 || !Number.isSafeInteger(Number(rawBitrate)))) {
        output.value = "Zadejte platný datový tok vstupního videa v bps (alespoň 2).";
        return;
    }
    const filter = `[0:v]crop=w=${w}:h=${h}:x=${x}:y=${y},boxblur=luma_radius=min(${radius}\\,floor((min(cw\\,ch)-1)/2)):luma_power=1[blur];[0:v][blur]overlay=x=${overlayX}:y=${overlayY},format=yuv420p[vout]`;
    // Nekopírujeme globální metadata ani metadata jednotlivých stop.
    // Kapitoly včetně jejich názvů zachováváme podle nastavení aplikace.
    const metadata = `-map_metadata:g -1 -map_metadata:s -1 -map_chapters 0 -metadata encoder= -metadata:s encoder= -fflags +bitexact`;
    // MKV zachová původní titulky, MP4 potřebuje textový formát mov_text.
    const subtitleCodec = document.getElementById("outputExt").value === ".mp4" ? "mov_text" : "copy";
    const outputOptions = `-c:a copy -c:s ${subtitleCodec}`;
    const encoder = `ffmpeg -i ${shellQuote(videoName)} -filter_complex ${shellQuote(filter)} -map '[vout]' -map '0:a?' -map '0:s?' ${metadata} -c:v hevc_videotoolbox -b:v`;
    if (mode === "manual") {
        output.value = `${encoder} ${Math.floor(Number(rawBitrate) * 0.8)} ${outputOptions} ${shellQuote(outputName)}`;
        return;
    }
    // Metadata mají přednost. Bez nich spočítáme průměr jen z paketů první
    // video stopy; celkový tok souboru by zahrnoval i zvuk a další stopy.
    const probe = entry => `ffprobe -v error -select_streams v:0 -show_entries ${entry} -of default=noprint_wrappers=1:nokey=1 ${shellQuote(videoName)}`;
    const calculate = `LC_ALL=C awk '/^[0-9]+$/ && $0 >= 2 { printf "%.0f", int($0 * 0.8); exit }'`;
    const packetProbe = `ffprobe -v error -select_streams v:0 -show_entries packet=pts_time,dts_time,duration_time,size -of compact=p=0:nk=0 ${shellQuote(videoName)}`;
    const packetBitrate = `LC_ALL=C awk -F '[|=]' '
  {
    pts = dts = ""; duration = size = 0
    for (i = 1; i < NF; i += 2) {
      key = $i; value = $(i + 1)
      if (value !~ /^-?[0-9]+([.][0-9]+)?$/) continue
      if (key == "pts_time") pts = value
      if (key == "dts_time") dts = value
      if (key == "duration_time" && value > 0) duration = value + 0
      if (key == "size" && value > 0) size = value + 0
    }
    time = (pts != "" ? pts : dts)
    if (time == "" || size <= 0) next
    time += 0
    if (!count || time < start) start = time
    if (!count || time + duration > end) end = time + duration
    bytes += size; count++
  }
  END {
    if (count && end > start) {
      rate = int(bytes * 8 / (end - start) * 0.8)
      if (rate >= 1) printf "%.0f", rate
    }
  }'`;
    output.value = `bps=$(${probe("stream_tags=BPS,BPS-eng")} | ${calculate})\n` +
        `if [ -z "$bps" ]; then bps=$(${probe("stream=bit_rate")} | ${calculate}); fi\n` +
        `if [ -z "$bps" ]; then\n` +
        `  printf '%s\\n' 'Metadata neobsahují datový tok. Počítám ho z video paketů; u velkého souboru to může chvíli trvat…' >&2\n` +
        `  bps=$(${packetProbe} | ${packetBitrate})\nfi\n` +
        `if [ -n "$bps" ]; then\n  ${encoder} "$bps" ${outputOptions} ${shellQuote(outputName)}\n` +
        `else\n  printf '%s\\n' 'Datový tok videa se nepodařilo zjistit. Zvolte ruční zadání bps.' >&2\n  false\nfi`;

}

for (const [id, source] of [["videoName", "inputSource"], ["videoExt", "inputSource"],
    ["outputName", "outputSource"], ["outputExt", "outputSource"],
    ["videoWidth", "resolutionSource"], ["videoHeight", "resolutionSource"]]) {
    document.getElementById(id).addEventListener("input", () => {
        if (source === "resolutionSource" && loadingVideoMetadata) resolutionEditedDuringLoad = true;
        setValueSource(source, "manual", "Upraveno ručně");
    });
}

["encryptFilename", "filenamePassword", "bitrateMode", "targetBitrate", "videoName", "outputName", "videoExt", "outputExt", "videoWidth", "videoHeight", "blurRadius"]
    .forEach(id => document.getElementById(id).addEventListener("input", generateCommand));

document.getElementById("copyBtn").addEventListener("click", async function () {
    const value = document.getElementById("output").value;
    if (!value.startsWith("ffmpeg ") && !value.startsWith("bps=$(")) return;
    try {
        await navigator.clipboard.writeText(value);
        this.innerText = "Zkopírováno!";
        setTimeout(() => { this.innerText = "Zkopírovat příkaz"; }, 2000);
    } catch {
        this.innerText = "Kopírování selhalo";
        setTimeout(() => { this.innerText = "Zkopírovat příkaz"; }, 2000);
    }
});
if (typeof ResizeObserver !== "undefined") new ResizeObserver(updateBlurPreview).observe(stage);
else window.addEventListener("resize", updateBlurPreview);
generateCommand();
