# opencode-path-guard-plugin

[English](./README.md) · [Русский](./README.ru.md) · **Latviešu**

Spraudnis opencode v2.4.x bloķē meklēšanu no failu sistēmas saknes un piekļuvi aizsargātām mapēm. Pēc noklusējuma aizsargāta `/mnt/device`. Pārbaude ņem vērā simboliskās saites, darba mapi un vecākmapes.

Instalēšana

```sh
mkdir -p ~/.config/opencode/plugins
cp src/index.ts ~/.config/opencode/plugins/path-guard.ts
```

Pievienojiet [piemēra](examples/opencode.json) noteikumus failam `~/.config/opencode/opencode.json`. Vienam projektam izmantojiet `.opencode/plugins/`. Pārstartējiet opencode. Pārbaudiet, vai meklēšana parastā projekta mapē darbojas un pieprasījums piekļūt aizsargātam ceļam tiek noraidīts.

Iestatījumi

Failā [path-guard.json](examples/path-guard.json) norādiet aizsargātos ceļus (`blockedPaths`), saknes bloķēšanu (`blockRoot`), atļautos mainīgos (`allowedVars`), iegultā koda aizliegumu (`denyInlineCode`) un iestatījumu aizsardzību (`protectConfig`). Saglabājiet failu mapē `~/.config/opencode/`. Kamēr ir aizsargāti ceļi, aizsargātas arī to vecākmapes, ieskaitot sakni.

Lai nodotu `options`, automātiskās ielādes vietā izmantojiet atsevišķu mapi un absolūto ceļu failā `opencode.json`. Neinstalējiet spraudni divreiz.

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

Projekta iestatījumi var tikai pastiprināt ierobežojumus. Ja parādās `[path-guard] config ignored`, pārbaudiet [shēmu](schema/path-guard.schema.json) un pārstartējiet lietotni. Spraudnis nepārbauda palaisto skriptu saturu un ceļus, ko programma izvēlas izpildes laikā. Pilnīgai izolācijai vajadzīga smilškaste.

```sh
node --test 'test/*.test.ts'
```

[LICENSE](LICENSE)
