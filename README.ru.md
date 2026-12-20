# opencode-path-guard-plugin

[English](./README.md) · **Русский** · [Latviešu](./README.lv.md)

Плагин opencode v2.4.x блокирует поиск от корня файловой системы и обращения к защищённым каталогам. По умолчанию защищён `/mnt/device`. Проверка учитывает символические ссылки, рабочий каталог и родительские пути.

## Установка

```sh
mkdir -p ~/.config/opencode/plugins
cp src/index.ts ~/.config/opencode/plugins/path-guard.ts
```

Добавьте правила из [примера](examples/opencode.json) в `~/.config/opencode/opencode.json`. Для установки в одном проекте используйте `.opencode/plugins/`. Перезапустите opencode. Проверьте, что поиск в обычной папке проекта работает, а запрос доступа к защищённому пути отклоняется.

## Настройка

В [path-guard.json](examples/path-guard.json) задайте защищённые пути (`blockedPaths`), блокировку корня (`blockRoot`), разрешённые переменные (`allowedVars`), запрет встроенного кода (`denyInlineCode`) и защиту конфигурации (`protectConfig`). Сохраните файл в `~/.config/opencode/`. Пока есть защищённые пути, их родительские каталоги, включая корень, тоже защищены.

Для передачи `options` вместо автоматической загрузки используйте отдельную папку и абсолютный путь в `opencode.json`. Не устанавливайте плагин дважды.

```sh
mkdir -p ~/.config/opencode/path-guard
cp src/index.ts ~/.config/opencode/path-guard/index.ts
```

```json
{
  "plugins": [
    { "package": "/home/YOU/.config/opencode/path-guard", "options": { "blockedPaths": ["/mnt/device", "/srv/backups"] } }
  ]
}
```

Настройки проекта могут только усилить ограничения. При сообщении `[path-guard] config ignored` проверьте [схему](schema/path-guard.schema.json) и перезапустите приложение. Плагин не контролирует содержимое запущенных скриптов и пути, выбранные программой во время работы. Для полной изоляции нужна песочница.

```sh
node --test 'test/*.test.ts'
```

[LICENSE](LICENSE)
