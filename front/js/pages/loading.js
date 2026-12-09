const loading = document.getElementById("loading");
const flower = document.querySelector(".flower");
const loadingText = document.querySelector(".loading-text");
const startButton = document.getElementById("startButton");
const enterButton = document.getElementById("enterButton");

const messages = [
    "ゆんたく中...",
    "沖縄のみんなと接続中...",
    "最新の投稿を集めています..."
];

let messageIndex = 0;

function changeMessage(message) {
    loadingText.classList.add("change");

    setTimeout(() => {
        loadingText.textContent = message;
        loadingText.classList.remove("change");
    }, 300);
}

const messageTimer = setInterval(() => {
    messageIndex = (messageIndex + 1) % messages.length;
    changeMessage(messages[messageIndex]);
}, 900);

// テスト用：3秒後に完了画面へ
setTimeout(() => {
    clearInterval(messageTimer);

    flower.classList.add("stop");

    changeMessage("めんそ～れ～");

    setTimeout(() => {
        startButton.classList.add("show");
    }, 400);
}, 3000);

// ボタンを押したらタイムラインへ
enterButton.addEventListener("click", () => {
    loading.classList.add("fade-out");

    setTimeout(() => {
        window.location.href = "home.html";
    }, 600);
});
