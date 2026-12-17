if (location.hash === "#en") {
  document.documentElement.lang = "en";
  document.querySelector("#message").textContent =
    "HLS Browser could not start. Check access to your profile and try again.";
}
const failure = document.querySelector("dialog");
failure.onclose = () => window.close();
failure.querySelector("button").onclick = () => failure.close();
failure.showModal();
