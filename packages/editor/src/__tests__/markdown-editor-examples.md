# Возможности Markdown в Type Club

## 1\. Стилизация текста и инлайны

Здесь мы проверяем базовое форматирование и его комбинации:

- Это **жирный текст** и __жирный через подчеркивание__.

  - Это *курсив* и _курсив через подчеркивание_

    - Это ~~зачеркнутый текст~~, а вот так выглядит ==выделенный (marked) текст==.

      - Комбинация: ***~~Жирный курсив с зачеркиванием~~***

        - Инлайн код: `const debug = true;` внутри строки.

## 2\. Списки и вложенность

1. Первый нумерованный элемент.

2. Второй элемент.

   - Вложенный ненумерованный список.

   - Еще один подпункт с `inline_code`

3. Третий элемент с цитатой внутри:

   > «Цитаты могут находиться внутри списков. Это проверяет корректность отступов в контейнерах».

## 3\. Математические формулы (LaTeX)

Проверка инлайн-режима: Энергия покоя выражается знаменитой формулой $E = mc^2$.

Проверка блочного режима (Math block):

$$
\frac{n!}{k!(n-k)!} = \binom{n}{k}
$$

И более сложная структура:

$$
I = \int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}
$$

## 4\. Таблицы и изображения

| Инструмент | Поддержка | Скорость | Примечание |
|------------|-----------|----------|------------|
| Markdown   | ✅         | Высокая  | Текст      |
| LaTeX      | ✅         | Средняя  | Формулы    |
| HTML       | ⚠️        | Низкая   | Кастом     |

![Значок Type Club](data:image/png;base64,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 "Type Club")

## 5\. Блоки кода с подсветкой

```python
def hello_markdown():
    # Проверка синтаксиса Python
    text = "Hello, world!"
    for char in text:
        print(f"Current char: {char}")

hello_markdown()
```

```javascript
// Проверка синтаксиса JavaScript
const theme = {
  colors: ['#fff', '#000'],
  active: true
};
```

---

## 6\. Горизонтальная черта и финализация

Выше вы видите `---`, а вот еще одна:

---

Конец тестового сообщения.

---

## Расширенная разметка

[К началу примеров](#1-стилизация-текста-и-инлайны)

- [x]  Проверить индексы H~2~O, X^2^ и шорткод :rocket:
- [ ] Проверить ссылку[^1] и повторное упоминание[^1].
  - [x] Вложенное задание[^источник]

Абзац с **жирным** и ==подсветкой==, ||скрытый текст|| и [ссылка](https://example.com).

| Формула | Пример |
|:---|---:|
| $E = mc^2$ | H~2~O :rocket: [^7] |
| X^2^ | **Текст** и `code` |

Markdown
: Язык разметки.
: Формат **текстовых** документов.

LaTeX
: Система вёрстки.

> [!NOTE] Обратите внимание
> Внутри поддерживается *форматирование*.

> [!TIP]+ Подсказка
> - Первый шаг
> - Второй шаг

> [!WARNING]- Подробнее
> Проверить при печати.

> [!IMPORTANT]
> Сноска `[^7]` сохранит номер при перемещении абзаца.

> [!CAUTION]
> Внутри обратных кавычек `H~2~O` остаётся исходным текстом.

> [!INFO]
> Наберите `/` в начале строки, чтобы найти команду.

> [!SUCCESS]
> Обе ссылки на первую сноску ведут к одному определению.

> [!QUESTION]
> Как вернуться из сноски к тексту? Нажмите **Shift+Enter**.

> [!DANGER]
> При печати содержимое свёрнутых блоков раскрывается.

> [!BUG]
> Проверьте сочетание ==подсветки== и ||спойлера|| в одной строке.

> [!EXAMPLE]
> Степень X^2^ и индекс H~2~O можно сочетать с *курсивом*.

> [!QUOTE]
> «Краткость — сестра таланта». Антон Чехов.

```mermaid
graph TD;
A-->B;
A-->C;
```

## Буквальный текст и незавершённый ввод

\[^1\] \:rocket: X\^2^ H\~2~O и `[^7] :rocket: X^2^`

[^без-конца

> [!UNKNOWN] Обычная цитата

:unknown_emoji: X^2 H~2

[^1]: Первая сноска с **выделением**.

[^7]: Порядок задаёт автор.

[^источник]: [Дополнительный материал](https://example.com)
