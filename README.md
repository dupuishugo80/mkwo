# mkwo

Serveur multijoueur pour Mario Kart World sous Pit Stop : il héberge les rooms et les courses sans faire tourner le jeu. Node 24, aucune dépendance npm.

Deux programmes, pas encore réunis :

- `src/host.ts` : la room et la course, sans jeu (voir « Hôte sans jeu »)
- `src/server.ts` : reçoit une course en direct, la décode, l'enregistre (SQLite) et l'affiche

`gate/` gère la connexion des jeux : `gate/build.sh [compilateur]` le construit (Linux ou Windows). `lobby/` est l'annuaire des rooms de Pit Stop, en conteneur.

**Côté joueur**, il faut Pit Stop `ps5-0.5.1` ou plus récent : le correctif du « Mode sans fil local » y est ([PR #129](https://github.com/exploitizm/mkw-pit-stop/pull/129), acceptée). La version 0.5.0 plante en ouvrant ce mode. Aucune autre modification n'est nécessaire. Le serveur et les joueurs doivent annoncer la même version de Pit Stop (`data/host/build.json`) ; tous les essais ont été faits avec la 0.5.0 corrigée.

`data/` n'est pas dans le dépôt : il contient des fichiers tirés de la copie du jeu de son propriétaire et les courses jouées.

## Serveur maître

```
npm start                                   # site : http://127.0.0.1:11480, flux des jeux : 127.0.0.1:11470
npm run replay -- course.cap cles.txt --speed 4   # rejoue une capture comme si elle était en direct
npm test
```

Variables : `MASTER_HOST`, `MASTER_HTTP_PORT`, `MASTER_FEED_PORT`, `MASTER_DB`.
Le jeu envoie son flux avec le plugin `livefeed` (`MKW_MASTER=adresse:port`), qui n'est pas dans ce dépôt.

- `feed.ts` flux reçu, `pia.ts` déchiffrement et découpage, `decode.ts` karts et événements
- `race.ts` début et fin de course, `ranking.ts` places (le jeu ne les envoie pas), `store.ts` base

Limites : pas d'authentification du flux (écoute locale seulement), une course par connexion, deux jeux de la même
room feraient deux courses, départ estimé à environ 0,5 s, ni tours ni arrivée, jeu 1.9.0 seulement.

## Hôte sans jeu (essai)

`node src/host.ts [port]` ouvre une room sans jeu : `gate/` (moteur de session de Pit Stop) gère la connexion, `host.ts` parle le protocole du jeu. Il lui faut `data/host/`, tiré de la copie du jeu de son propriétaire et jamais publié. Un seul programme à la fois peut tenir le port 11460.

Ce que le serveur décide lui-même :

- **circuits** : il propose trois trajets au départ du lieu où la course précédente s'est finie (`courses.ts`, liste dans `data/host/courses.json`) ;
- **règles** : `HOST_RULES='{"class":"100cc","teams":2,"items":"explosive","cpu":"none","races":4,"pause":10}'` (`rules.ts`). Le jeu remplace par sa valeur par défaut un nombre de courses ou une pause absents de son menu. IA et batailles : affichées par le jeu, jamais jouées ;
- **vote** : il compte les voix et tire au sort parmi elles, comme le jeu. Le jeu attend aussi un vote de l'hôte : il répète celui d'un joueur et ne compte pas ;
- **arrivée et classement** : ordre et chronos mesurés par le serveur, enregistrés dans la base (`recorder.ts`, table `result`) et affichés par le site ;
- **kart de l'hôte** : le jeu en exige un. Il est envoyé hors de la carte et reste visible seulement dans la liste des joueurs (« Saga », dernier).

Testé sur PC le 30/12 avec un jeu invité : vote, course complète, classement enregistré, puis vote et départ de la deuxième course.

`HOST_PLAYERS=2` attend deux invités avant de lancer la session (1 par défaut). Testé sur PC le 31/12 avec deux jeux : série complète de trois courses, jusqu'à l'écran final, résultats dans la base.

Limites : jamais plus de deux invités, départ ou retour d'un invité en cours de session non géré, chrono jamais comparé à celui du jeu. Le reste du dialogue (entrée dans la room, chargement, départ) vient encore d'une partie enregistrée (`data/host/session.jsonl`). `HOST_DEBUG=1` ou `2` détaille le journal, `HOST_UNTIL=30` s'arrête avant le lancement.
