# CLAUDE.md

Serveur multijoueur pour Mario Kart World (1.9.0) sous l'émulateur Pit Stop. **Répondre en français.**

Lire aussi : `STATUS.md` (où on en est, protocole, bugs réglés, suite) avant toute reprise, `README.md` (utilisation).

## But et décisions prises

- Un serveur maître sur `saga` (homelab) crée les rooms, gère les connexions, héberge la course et sait tout ce qui s'y passe. **Sans faire tourner le jeu** : le protocole réseau est réécrit ici.
- C'est le serveur qui enregistre les événements, jamais les jeux.
- Ne plus proposer une course hébergée par un joueur, ni un jeu lancé sur le serveur.
- `mkwo` = le serveur. L'émulateur reste dans son fork.
- **Modifier l'émulateur est autorisé, une fois que le serveur fonctionne** (décision du 31/12/2026) : interface du jeu, choix du serveur, classement général, comptes, etc. Avant cela, seulement les correctifs nécessaires. Voir « Modifier l'émulateur ».
- La fluidité du jeu sur PC n'est pas un sujet.

## Règles impératives

- **Ne rien envoyer, modifier ni supprimer sur la PS5 ou sur saga sans accord explicite.** Lire les journaux de la console par FTP est permis.
- **Ne pas commiter ni pousser sans demande.** Donner les commandes à Hugo. Git en SSH seulement, clé et règles dans `E:\src\homelab\CLAUDE.md`. Jamais `gh` (connecté à un autre compte).
- **Ne jamais publier `data/`** : fichiers tirés de la copie du jeu, clés, parties jouées. Même chose pour les captures (`.cap`), leurs fichiers `keys-*.txt`, le jeu et un `eboot.bin` construit.
- Aucun secret dans le code, les journaux, la doc ou les réponses. La clé fixe du jeu n'existe que dans `data/host/fixed-key.bin`.
- Distinguer « testé sur PC », « testé en jeu sur PS5 » (Hugo seul le confirme) et « déduit, pas testé ».
- N'arrêter que les programmes lancés par soi. Hugo peut jouer sur le même PC.
- Ne pas supprimer les dossiers listés plus bas sans demander.

## Règles de code

- Node 24 ou plus, TypeScript exécuté directement (pas de compilation), modules ES, imports avec `.ts`, **aucune dépendance npm**. Donc pas d'`enum`, de `namespace` ni de propriétés déclarées dans le constructeur.
- Commentaires rares, en anglais, seulement pour ce qui est complexe. Messages de journal en anglais, documentation en français.
- Champs privés avec `#`. Un fichier par sujet, avec son `*.test.ts` à côté.
- Une constante du protocole (hash, position de bit) porte un nom et son origine est notée dans `STATUS.md`.
- `gate/pitstop/` vient de Pit Stop (MIT) : le modifier le moins possible et tenir à jour son `README.md`.
- Messages de commit : `feat: …`, `fix: …`, en anglais.

## Le dépôt

| Chemin | Rôle |
|---|---|
| `src/host.ts` | La room et la course sans jeu : dialogue, script, joueurs, vote, départ, arrivée |
| `src/gate.ts`, `gate/` | Porte d'entrée réseau : moteur de session de Pit Stop en C, piloté par stdin/stdout |
| `src/pia.ts` | Chiffrement et découpage des paquets du jeu |
| `src/reliable.ts` | Flux fiables numérotés (`8:100`, `8:101`, `11:100`) |
| `src/roster.ts`, `objects.ts`, `link.ts` | Liste des participants, barrière de création des objets, calculs communs |
| `src/departure.ts`, `standin.ts` | Départ d'un joueur : accord entre ceux qui restent, puis kart repris par l'ordinateur |
| `src/players.ts` | Ce que l'enregistrement dit du joueur 1, réécrit pour les joueurs présents |
| `src/courses.ts`, `rules.ts` | Circuits, vote, règles |
| `src/decode.ts` | Karts et événements, masque des joueurs présents |
| `src/recorder.ts`, `store.ts` | Enregistrement d'une course de notre room, base SQLite |
| `src/server.ts`, `feed.ts`, `race.ts`, `ranking.ts`, `replay.ts`, `capture.ts`, `check.ts`, `web/` | Serveur maître v1 : reçoit le flux d'un jeu, reconstruit la course, l'affiche |
| `src/bot.ts` | Joueur sans jeu, incomplet : ne va pas au-delà des règles |
| `lobby/` | Annuaire des rooms de Pit Stop, en conteneur |
| `data/` | Ignoré par Git. `host/` : fichiers de la room, partie enregistrée (`session.jsonl`), circuits. `host.log`, `master.db` |

## Construire et lancer

Commandes pour Git Bash, depuis `E:\src\mkwo`.

```sh
npm test                    # 35 tests au 01/01/2027
HOST_PLAYERS=2 HOST_DEBUG=1 node src/host.ts > data/host.log 2>&1     # room sans jeu, UDP 11460
npm start                   # site http://127.0.0.1:11480, flux 127.0.0.1:11470

# gate (à refaire après un changement dans gate/ ; host arrêté)
bash gate/build.sh /e/src/ps5/mkw-ranked/mkw-pit-stop/build/win/llvm-mingw/bin/x86_64-w64-mingw32-clang.exe
bash gate/build.sh          # sous Linux
```

Variables de `host.ts` : `HOST_PLAYERS` (invités attendus, 1), `HOST_RULES` (JSON, voir README), `HOST_DEBUG` (1 ou 2), `HOST_UNTIL` (seconde du script où s'arrêter), `HOST_SCRIPT`, `MKW_GATE`, `MASTER_DB`, `HOST_IDLE` (90 s : inactif exclu avant une série), `HOST_VOTE` (90 s : exclu s'il ne vote pas), `HOST_STUCK` (120 s : exclu s'il bloque une autre étape), `HOST_REOPEN` (15 s : room ouverte entre deux séries), `HOST_RETURN` (45 s de plus s'il manque un joueur). Pour les tests seulement : `HOST_SERIES` (longueur d'une série), `HOST_SHORT_RACE` (termine la course après n secondes).

Variables de `bot.ts` : `BOT_NAME`, `BOT_IDLE=1` (ne choisit rien), `BOT_NOVOTE=1` (ne vote pas), `BOT_QUIT` et `BOT_LEAVE` (part après n secondes dans la room, ou dans la course 1 ; `BOT_LEAVE=vote` ou `load` : pendant le vote ou le chargement), `BOT_FINISH` (durée de sa course), `BOT_ASTRAY=1` (reste sur le circuit enregistré au lieu de suivre l'autre joueur), `BOT_LEAVE_RACE` (course où il part, 1), `BOT_VANISH=1` (coupé net, sans prévenir), `BOT_LOOK=cc41626f0c5d9a7b1815` (autre personnage : à utiliser pour tout test de départ), `BOT_DEBUG=1` (écrit tout le dialogue).

## Autour du dépôt : `E:\src\ps5\mkw-ranked\` (non versionné)

| Chemin | Contenu |
|---|---|
| `pit-stop/build/dist/windows/mkw.exe` | **L'émulateur corrigé utilisé sur PC.** L'exécutable doit s'appeler `mkw.exe` |
| `pit-stop/` | Sources 0.5.0 (tag `ps5-0.5.0`, `e8981af`) + correctif `SetProtocol` + `MKW_PORT_VERSION` |
| `game-pc/` | Le jeu et la sauvegarde de Hugo sur PC. **Ne pas y toucher** |
| `game-lab/`, `game-lab2/` | Deux copies pour les tests. Journal : `logs/mkw.log` ; captures : `mods/netcap/`, clés : `mods/netkeys/` |
| `telemetry/src/*.c` | Plugins de test PC : `pilot` (pilote et sonde le jeu), `netcap`, `netkeys`, `livefeed`, `recorder` |
| `telemetry/NOTES.md` | Notes brutes de rétro-ingénierie, avec les méthodes |
| `analyse/` | Scripts de test et de décodage |
| `env.sh` | À sourcer avant de construire l'émulateur |
| `ps5-fix/`, `ps5-backup/`, `ps5-builder/`, `ps5-online/` | `eboot.bin` corrigé et ses scripts, **originaux de la console**, constructeur officiel, `mkw.ini` de la PS5 |
| `mkw-pit-stop/`, `pit-stop-ldn/`, `pit-stop-fix/` | Clone de travail (compilateur, outils), branches de correctifs |
| `server/master` | Ancienne copie de ce dépôt, plus utilisée |
| `jouer-pc*.bat`, `serveur-maitre.bat` | Lanceurs pour Hugo |

- Fork de l'émulateur, clone de Hugo : `E:\src\ps5\mkw-pit-stop`. La [PR #129](https://github.com/exploitizm/mkw-pit-stop/pull/129) est acceptée et le `main` du fork sur GitHub est à jour. Le clone local est encore sur `fix/ldn-set-protocol`, avec un `main` en retard.
- Jeu : `E:\games\switch2\Mario Kart World (v1.9.0).nup`. `game-pc` le lit à cet endroit : ne pas le déplacer.
- PS5 : titre `PPSA99193` dans `/data/homebrew/`, adresse et procédure dans `ps5-fix/deploy_eboot.py`.
- saga : accès dans `E:\src\homelab\CLAUDE.md`. Lobby de test : `~/mkw-test/lobby`, UDP 11461.

### Modifier l'émulateur

- `main` du fork reste une copie de l'officiel. Nos fonctions vont sur une branche à part, en touchant le moins possible au code existant, pour suivre ses mises à jour.
- **Les fonctions en ligne sont refusées par le dépôt officiel** (serveurs, rooms, classements : `CONTRIBUTING.md`). Elles restent chez nous. Seuls les correctifs et les points d'accroche génériques peuvent faire l'objet d'une PR.
- Commencer par l'API de plugin : l'extension `ui` (`runtime/plugin/mkw_ui.h`) ajoute pages, onglets, éléments d'accueil, notifications et textes traduits. Modifier l'émulateur seulement pour ce qu'elle ne permet pas. L'écran de démarrage ne la charge pas encore dans ce fork.
- Sur PS5, un plugin se lie à la construction : `tools/ps5/build_game.py --plugin DOSSIER`.
- Lire `AGENTS.md` et `CONTRIBUTING.md` du fork avant d'écrire du code. Rien du jeu dans Git.

### Construire l'émulateur PC

```sh
cd /e/src/ps5/mkw-ranked/pit-stop; . ../env.sh
uv run tools/build/windeps.py                                          # la première fois
uv run tools/build/build.py --target windows --dist --runtime-only
uv run tools/build/dist.py --target windows
```

Fermer le jeu avant. `env.sh` fixe `MKW_PORT_VERSION=ps5-0.4.3-79-ge5fd1c03`, la version que la PS5 annonce vraiment : sans elle, PC et PS5 ne se voient pas. Faire `unset MKW_PORT_VERSION` pour construire `main`.

### Construire l'`eboot.bin` PS5

`ps5-fix/build_eboot.py` ajoute le correctif avec le constructeur officiel Windows ; il n'écrit que dans `ps5-fix/`. `deploy_eboot.py` **modifie la console** : accord obligatoire. Sur PS5, un plugin doit être lié dans `eboot.bin`.

### Construire le plugin `pilot`

Depuis `/e/src/ps5/mkw-ranked`, puis copier dans `game-lab{,2}/mods/pilot/plugin/`, jeux fermés :

```sh
pit-stop/build/win/llvm-mingw/bin/x86_64-w64-mingw32-clang.exe -std=c11 -O2 -Wall -shared -static \
  -Ipit-stop/runtime/plugin -o telemetry/pilot.dll telemetry/src/pilot.c -lws2_32
```

## Tester avec de vrais jeux (PC)

Dans `/e/src/ps5/mkw-ranked/analyse`. Chaque jeu prend 9 à 10 Go : deux au maximum sur 32 Go, trois est impossible. **Demander à Hugo de fermer Chrome, Discord et VS Code.**

| Commande | Effet |
|---|---|
| `bash races.sh 1`, puis `races.sh 2 2`, `races.sh 3 3` | Entrée et course 1, puis chaque course suivante de la même session (3 à 6 min chacune, au premier plan). `PLAYERS=1` : un seul jeu. `races.sh 3` enchaîne tout. Images `ui/r1-a1.jpg` (course 1, départ, jeu 1), `r1-b1.jpg` (arrivée) |
| `bash round.sh` | Tout redémarrer, entrer, choisir, voter, jusqu'au départ |
| `bash both.sh`, puis `play2.sh`, puis `vote2.sh` | Les mêmes étapes une par une |
| `bash rehost.sh 3300` | Redémarre l'hôte seul |
| `bash stop.sh` | Ferme les jeux de test et l'hôte. **Toujours finir par là** |
| `node pad.mjs "press A 200" "wait 1000" "shot nom"` | Manette et capture d'écran ; `PILOT_PORT=11490` (jeu 1) ou `11491` (jeu 2) |
| `SHOTS=14 bash rank.sh nom` | Un jeu dans une room à part (port 11560, base et journal séparés), **sans gêner celle de Hugo** ; images de la place affichée dans `ui/nom.jpg`. Le kart du labo avance tout seul : `FIRST= WAIT=8 DRIVE="press B 4500"` le freine dès le départ |
| `CTL=1 LAB_MODS= bash solo.sh` | Un jeu **sans aucun plugin**, piloté par `MKW_CTL` (canal de commande de l'émulateur). `CTL=1` marche aussi avec `pad.mjs` |
| `bash salon.sh` | Un jeu et un bot dans la room à part ; le bot part avant toute course, un autre prend sa place (1 min 45) |
| `HOST_SHORT_RACE=60 bash depart.sh` | Le même, mais le bot part en pleine course et revient à la réouverture (6 min). Sortie dans `ui/d<n>.jpg` |
| `BOT_NOVOTE=1 HOST_VOTE=20 HOST_SHORT_RACE=30 BOT_FINISH=25 LEAVE=9999 TOURS=30 bash depart.sh` | Le bot est exclu parce qu'il ne vote pas (5 min). `LEAVE=vote` ou `load` : il part de lui-même. Raccourci : course de 30 s |
| `bash entieres.sh` | Série de trois courses raccourcies puis première course de la suivante, un jeu et un bot (12 min). `LEAVE1=12` : le bot part et revient. `ONE_BOT=1` avec `depart2.sh` : pas de second bot à la réouverture |
| `bash suite.sh` | Départ au chargement, série de deux courses sans retour, puis départ en course sans raccourci (environ 20 min). Journaux et images dans `data/lab/suite-*` |
| `LEAVE=vote bash vraicourse.sh` | Un vrai jeu héberge deux bots **jusqu'en course**, l'un part au vote. Journal `data/lab/vrai-1.log` |
| `bash sansvote.sh` | Un jeu seul qui ne vote pas à la deuxième course (5 min), images `ui/v<n>.jpg` |
| `bash vraihote.sh` | **Un vrai jeu héberge deux bots, l'un part** : montre ce que dit un vrai hôte (1 min 30), dans `data/lab/vrai-<n>.log`. `vrairetour.sh` : un troisième bot prend sa place. À utiliser dès qu'un message de l'hôte est inconnu |
| `fin.ps1` (outil PowerShell) | Ferme ces quatre essais, et rien d'autre |
| `powershell -File guard.ps1` | Surveille la mémoire 58 min : la libère sous 3,5 Go, ferme les jeux de test sous 1,2 Go. À lancer avant un test |

- Le premier diagnostic est `data/host.log` : `grep -E 'waiting|votes|starts|finished|left|no answer'`. `waiting at … for …` donne le message que l'hôte attend, et de qui.
- `press A 330000` suffit à finir une course : les aides à la conduite sont actives dans les sauvegardes de test.
- Décodage : `decode.py FICHIER début` (messages `8:100` avec leurs champs), `fields.mjs hash…` (champs lus dans un jeu en marche), `see_all.py capture de à`, `see_state.py` (`5:101`), `duo.py` puis `session.py` (capture → `session.jsonl`), `subs.mjs`, `stack.py`.
- Désassemblage : `../pit-stop/.venv/Scripts/python.exe dd.py adresse`. Les autres scripts Python : `pyenv/Scripts/python.exe`.

## Pièges connus

- Ne jamais lancer `python` ou `python3` seuls : le raccourci du Store bloque.
- Un seul programme peut tenir le port UDP 11460. Un ancien hôte resté ouvert fait tester l'ancien code.
- Après une session cassée, redémarrer les deux jeux (`both.sh`) au lieu de réutiliser la room.
- Avant de lire un pointeur avec `pilot`, utiliser `peek` (protégé) : une lecture nulle ferme le jeu.
- `override_address` d'un plugin n'attrape que les appels indirects.
- `du` et `cp -r` sur les dossiers du jeu sont interminables : `robocopy` (le code 1 veut dire réussi).
- `ffmpeg drawtext` plante sur ce PC.
- Les `.bat` doivent rester en CRLF.
- Le serveur FTP de la PS5 déchiffre les exécutables signés à la lecture : envoyer `SELF` une fois pour l'éviter, sinon la sauvegarde est inutilisable.
- Claude Code peut tuer une tâche en arrière-plan quand la mémoire manque ; les jeux qu'elle a lancés restent ouverts : `stop.sh`.

## En fin de session

Fermer jeux et hôte, relancer `npm test`, mettre à jour `STATUS.md` (fait, testé ou non, suite), puis donner à Hugo les commandes de commit.
