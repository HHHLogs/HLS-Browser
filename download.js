const button = document.querySelector("button[data-parts]");
const info = document.querySelector("[role=status]");
const { parts, sha256, filename } = button.dataset;
let objectUrl;
button.addEventListener("click", async () => {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  button.disabled = true;
  try {
    const chunks = [];
    for (let i = 0; i < Number(parts); i++) {
      info.textContent = "Загрузка · " + (i + 1) + " из " + parts;
      const response = await fetch(
        "build-" + sha256.slice(0, 12) + ".part" + String(i).padStart(2, "0"),
      );
      if (!response.ok) throw Error();
      chunks.push(await response.blob());
    }
    info.textContent = "Проверка SHA-256…";
    const file = new Blob(chunks, { type: "application/octet-stream" });
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    const sum = Array.from(new Uint8Array(bytes), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    if (sum !== sha256) throw Error();
    const save = document.createElement("a");
    save.download = filename;
    save.href = objectUrl = URL.createObjectURL(file);
    save.textContent = "Сохранить проверенный файл";
    info.replaceChildren(save);
    save.click();
  } catch {
    info.textContent = "Ошибка загрузки или проверки. Повторите попытку.";
  } finally {
    button.disabled = false;
  }
});
