# mkwo

Serveur multijoueur pour Mario Kart World sous Pit Stop : il héberge les rooms et les courses sans faire tourner le jeu. Node 24, aucune dépendance npm.

Deux programmes, pas encore réunis :

- `src/host.ts` : la room et la course, sans jeu (voir « Hôte sans jeu »)
- `src/server.ts` : reçoit une course en direct, la décode, l'enregistre (SQLite) et l'affiche

`gate/` gère la connexion des jeux : `gate/build.sh [compilateur]` le construit (Linux ou Windows). `lobby/` est l'annuaire des rooms de Pit Stop, en conteneur.

**Côté joueur**, il faut Pit Stop avec le correctif `nn::ldn::SetProtocol` ([PR #129](https://github.com/exploitizm/mkw-pit-stop/pull/129)) : sans lui, la version 0.5.0 plante en ouvrant « Mode sans fil local ». Aucune autre modification n'est nécessaire.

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

Testé sur PC le 30/12 avec un jeu invité : entrée, vote, course complète sans IA, arrivée, écran de classement, retour en piste et compte à rebours de la course suivante. L'hôte annonce la fin quand l'invité passe la ligne, avec le chrono mesuré par le serveur (départ estimé, comparaison avec le chrono du jeu pas encore faite).

Limites : règles, circuit et kart de l'hôte viennent d'une partie enregistrée (`data/host/session.jsonl`) ; le kart de l'hôte est donc un fantôme, déclaré arrivé juste après l'invité. Un seul invité. Deuxième course jamais menée. `HOST_DEBUG=1` ou `2` détaille le journal, `HOST_UNTIL=30` s'arrête avant le lancement.
