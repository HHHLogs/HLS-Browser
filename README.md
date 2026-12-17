<p align="center"><img src="assets/banner.svg" alt="HLS Browser" width="100%"></p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0--alpha-3989db" alt="Version">
  <img src="https://img.shields.io/badge/status-in%20development-orange" alt="Status">
  <img src="https://img.shields.io/badge/engine-Chromium-blue" alt="Engine">
  <a href="https://t.me/HLS_Browser"><img src="https://img.shields.io/badge/Telegram-HLS%20Browser-26A5E4?logo=telegram" alt="Telegram"></a>
</p>

# HLS Browser

HLS Browser — экспериментальный настольный браузер на базе Chromium с собственным интерфейсом, неоновой эстетикой и персонализируемыми пространствами для работы в интернете.

## Особенности

- **Standard Mode** — фирменная сине-неоновая тема.
- **Pixel Mode** — концепция отдельного пространства вкладок с пиксельными анимациями.
- **Night Mode** — чёрно-серая тема с плавными переходами.
- Вкладки, адресная строка, поиск и навигация.

Проект находится на ранней стадии разработки. Pixel Mode и Night Mode пока реализованы только в виде упрощённых стилей.

## Запуск из исходного кода

Требуется Node.js 22+ и npm.

```bash
git clone https://github.com/HHHLogs/HLS-Browser.git
cd HLS-Browser
npm install
npm start
```

Стабильных сборок пока нет. Запуск на целевых ОС ещё не проверен.

## Roadmap

- [x] Базовая структура Electron + TypeScript
- [x] Код вкладок и навигации
- [ ] Фирменный интерфейс и боковая панель
- [ ] Полноценный Pixel Mode
- [ ] Полноценный Night Mode
- [ ] История, закладки и настройки
- [ ] Тестирование и первые установочные сборки

Подробнее: [концепция проекта](docs/design.md).

## Сообщество

Новости и развитие проекта: **[Telegram — HLS Browser](https://t.me/HLS_Browser)**.

Об ошибках и предложениях можно сообщать в [Issues](https://github.com/HHHLogs/HLS-Browser/issues).
