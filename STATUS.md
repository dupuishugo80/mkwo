# État du projet

Au 1er janvier 2027. Règles de travail, chemins et commandes : `CLAUDE.md`. Sauf mention contraire, « testé » veut dire **sur PC, avec les jeux de test**.

## 1. En bref

- **Une série complète de trois courses à deux joueurs marche sur PC, dans une room sans jeu hôte** (31/12) : entrée, personnages, règles, votes, courses, arrivées, écran final, résultats dans la base.
- **Première course PS5 + PC dans la room sans jeu** (31/12, confirmée par Hugo) : la PS5 gagne en 147,5 s, le PC est resté immobile.
- **Série complète PS5 + PC, puis départ de la série suivante** (01/01, confirmés par Hugo) : 193,0 s, 141,6 s et 173,0 s sur PS5, le PC immobile.
- **Départ d'un joueur en pleine course** : la PS5 quittait 60 s après. Cause trouvée le 01/01 et corrigée, vérifiée sur PC, puis sur PS5 : course finie 107 s après le départ du PC, courses 2 et 3 finies, PC revenu dans la room. La course suivante à deux n'a pas été jouée (Hugo a fermé les deux jeux avant le départ).
- Jamais essayé : saga.
- Étapes 2 et 3 **non commitées** (dernier commit : `a37a6063`). `E:\src\ps5\mkw-ranked` n'est pas versionné : notes, scripts et plugins n'existent que sur ce disque.

## 2. Où on en est

| Sujet | État |
|---|---|
| Installation du jeu sur PS5, version PC équivalente | Fait |
| Plantage « 1J Sans fil local » | Corrigé sur PC et PS5, [PR #129](https://github.com/exploitizm/mkw-pit-stop/pull/129) **acceptée**, présente dans `ps5-0.5.1` (31/12) |
| Lobby de test sur saga | Fait : PS5 et PC se rejoignent, en direct et par le relais ; courses finies (confirmé par Hugo) |
| Télémétrie d'une course entre deux jeux | Positions, places, événements ; serveur maître v1 et site local |
| Étape 1 : hôte sans jeu, départ, arrivée, classement | Fait, un invité |
| Étape 2 : règles, circuits, vote et classement décidés par le serveur | Fait, un invité |
| **Étape 3 : deux joueurs** | **Série de trois courses réussie** |
| PC + PS5 dans la room sans jeu | Série complète et début de la suivante réussis (confirmé par Hugo, 01/01) |
| Déploiement sur saga, comptes, classement, versus, site public | À faire |
| Interface en jeu (serveurs, classement général) | Autorisée par Hugo, après le serveur |
| Scintillement de textures | En attente d'une vidéo ou d'une description de Hugo |

### Résultats mesurés

- Tests unitaires : 35 réussis, 0 échec.
- Série à deux joueurs (base, n° 7 à 9) : 149,4 et 152,3 s ; 204,5 et 215,6 s ; 157,4 et 163,5 s. Écran final : 10 et 8 points, conformes aux arrivées.
- Course 1 à deux (base, n° 6, Bateau volant → Stade Wario) : joueur 2 en 165,177 s, joueur 1 en 168,019 s. Écran : 4 points, 2 points, « Saga » 1 point. Départ environ 20 s après le vote.
- À un invité, première version : course complète en 147,906 s (base, n° 3).
- Serveur v1, sur une capture PC + PS5 : 9 647 paquets sur 9 647 lus, places exactes à 81,9 %, à une près à 96,5 %. Jamais essayé avec une vraie course en direct.
- Lobby de saga : 1 à 2 ms, aucune perte, environ 18 Kio/s par le relais, moins de 1 Mo de mémoire.

### Jamais testé

Plus de deux invités, invité qui part et revient, IA, équipes et batailles en course, chrono du serveur face à celui du jeu, saga, Internet.

### Séries et invité seul (31/12, après la réécriture pour plusieurs joueurs)

- Un invité : série de trois courses (179,6 s, 253,9 s, 186,4 s), puis **deuxième série ouverte et sa première course finie** (204,0 s), points repartis de zéro.
- **Sans aucun plugin de test** : entrée, vote et course finie (201,6 s).
- L'enchaînement de deux séries n'a pas été essayé à deux joueurs.

## 3. Comment ça marche

```
jeux (Pit Stop + correctif) ── UDP 11460 ──► gate (C) ── stdin/stdout ──► host.ts ──► recorder ──► master.db
                                              │ relaie aussi les paquets entre joueurs             server.ts : site
```

- `gate` tient la room et donne à chaque machine une adresse virtuelle `169.254.X.(n+1)`. Le jeu y parle sur le port 12345.
- `host.ts` rejoue **une partie enregistrée** entre deux jeux sans IA (`data/host/session.jsonl`), en réécrivant ce qui change : identités, horloge, numéros, joueurs, circuit, règles, chronos. Aux jalons (`milestones`), le script s'arrête jusqu'à la réponse de tous.
- À l'arrivée, le script saute à `finish` ; à la course suivante (`again`), il revient à `go`. Après la dernière course d'une série (`SERIES_OVER`), il revient au moment où l'hôte envoie les règles.
- L'enregistrement n'a qu'un invité. Les messages qui parlent de lui sont copiés pour chaque invité (`#copies`, `objectsOf`), et les masques de joueurs sont réécrits (`maskPlayers`, `players.ts`).
- Les jeux s'échangent directement leurs karts et objets : le serveur relaie et lit tout.
- Deux programmes encore séparés : `host.ts` écrit dans la base, `server.ts` affiche.

## 4. Ce qu'on sait du protocole (jeu 1.9.0)

Notation `protocole:port`, en décimal (`11:100` = `b:100` dans les journaux). Hash en hexadécimal tel qu'il passe sur le réseau. Bits de poids faible en premier. Adresses relatives à `main`.

### 4.1 Paquets (Pia)

- Clé de session = AES-128-ECB(clé fixe du jeu, identifiant de session). L'identifiant est public dans NetworkInfo, à `+0x10`, sur 16 octets.
- Numéro de session = CRC-64/XZ des octets 1 à 15 de l'identifiant. Chiffrement AES-128-GCM ; nonce = (adresse virtuelle de l'émetteur XOR les 32 bits bas du numéro), puis 8 octets de l'en-tête.
- En-tête, 29 octets : `32ab9864`, `90`, remplissage<<4 | (1 zstd, 2 pas encore connecté), destination, source, séquence (u16 chacun), taille du suffixe, nonce (8), signature (8).
- **Suffixe** : 2 octets par destinataire, même pour un envoi de groupe. S'il manque, le jeu ignore le paquet sans erreur.
- Messages : octet de présence (1 drapeaux, 2 taille, 4 protocole, 8 port), champs, données. Remplissage `ff`.

### 4.2 Entrée dans la room

1. Hôte `0:0` `011100b0` + compteur + 8 adresses, toutes les 0,5 s. Réponse `0112` avec le même compteur. Le compteur augmente à chaque entrée ou départ, et la liste repart à tous.
2. Invité `1:0` type 00, hôte type 02 (accord, avec numéro et versions) puis 05 (liste des joueurs), invité type 06.
3. Départ : type 03, réponse 04. Types 07 et 09 : signalent un autre joueur parti ou non entendu ; réponse au 07 inconnue.
4. `3:0`, 22 octets : ping et horloge de session (µs), l'invité se cale dessus.
5. `5:100` : liste des participants (version, ouverte ou fermée, identifiants dans l'ordre hôte, invité 1, invité 2…). Fermée quand tous l'ont répétée. Un invité peut proposer une version plus haute : l'hôte la prend si la liste est la même, sinon il la dépasse.

### 4.3 Flux fiables `8:100`, `8:101`, `11:100`

- En-tête 12 octets : drapeaux (`0f` premier, `07` suivants, `00` accusé), taille, numéro, plus ancien non acquitté, `07`, masque des destinataires. L'émetteur choisit son premier numéro.
- Le protocole 8 s'ouvre par les types 2 et 3 (210 octets ; identifiants triés par ordre **décroissant** à l'octet 20). Ensuite type 0 : compteur, compteur, taille, objet (u32), hash (u32), données.
- **Champs exacts des `8:100`** : le jeu garde pour chaque hash la largeur et le minimum de chaque champ (`[0x37ef8f0]+0x60 → +0x10`). Lecture : `analyse/fields.mjs`, copie dans `analyse/ui/fields.txt`. Nombre de bits exact pour les 36 hashes enregistrés. Un numéro de joueur est écrit +1.

### 4.4 Objets et confirmations (`8:101`, `620f3485`)

- Liste de (id 32 bits, état 2 bits). État 1 : « je l'ai » ; 2 : accord, valable seulement après le 1 de l'autre ; 0 : sens exact inconnu.
- Ids : joueur 100 + n, kart 1000 + n, kart d'IA 1100 + n (hôte : n = 0). L'accord sur un kart d'invité vient de son propriétaire, pas de l'hôte.
- **Chaque jeu retient, par kart, quelles stations ont dit « je l'ai ». Le chargement attend que chaque kart soit confirmé par toutes.**

### 4.5 Joueurs présents

- `5:101`, objet de session `0x1b5c` : masque de 8 bits au bit début + 13 + 32 + 61 (hôte = bit 0). C'est ce qui fait enregistrer un nouveau joueur.
- Autres masques, position en bits dans le message brut (en-tête de 9 octets compris pour `8:100`) :

| Flux | Message | Position | État |
|---|---|---|---|
| 8:100 | `5c1b0000` `f916088c` | 21×8+7 | vérifié |
| 8:100 | `5c1b0000` `784b429d` (ouvre chaque vote) | 21×8+23 | vérifié |
| 8:100 | `5c1b0000` `e09e1925` | 25×8+3 | vérifié en course 1 |
| 8:100 | `5c1b0000` `6f829a2e` | 27×8+2 | vérifié en course 1 |
| 11:100 | `9b007d…1000 4000 0098…` (session 1) | 18×8+2 et 22×8 | vérifié |
| 11:100 | `9b007d…3000 4001 0094…` (session 2) | 18×8+2 et 21×8+7 | vérifié en courses 2 et 3 |

- `afbe007f` : plage d'ids d'objets de chaque joueur, à partir de (2 + ordre d'entrée) × 1 000 000.
- `9d3dc6f3` : son champ joueur vaut 0 pour tous. Une seule copie.

**Liste des participants (`5:100`)** : son premier nombre est un masque, `(1 << nombre de joueurs) - 1`, pas une version. La liste des joueurs (`1:0` type 05) doit être répétée jusqu'à la réponse 06, qui porte sa version.

**Départ d'un joueur** (obtenu en faisant héberger un vrai jeu, `vraihote.sh`). Sans tout cet échange, le jeu qui reste abandonne après 30 s (« Une erreur de communication est survenue »), ou 60 s si seul le point 2 est fait :

1. L'hôte envoie deux fois la liste des joueurs : une fois avec le changement, une fois confirmée.
2. Chaque invité répète `1:0` type 07 (qui est parti). L'hôte répond **type 08** : son identifiant, la version de la liste, l'identifiant du joueur parti.
3. Sur `8:100` et `8:101`, chacun transmet aux autres le dernier message du joueur parti (type 04), puis répète son numéro chaque seconde (**type 06**). L'autre répond **type 07**, même contenu, quand il est d'accord. Un type 08 est un refus : le jeu n'a pas encore vu le départ, il faut continuer.
4. Objets du joueur parti : `100+i:0`, `1000+i:0`. En course, l'hôte annonce dans le même message `1100+i:1`, le kart repris par l'ordinateur.
5. **L'hôte doit conduire ce kart** : envoyer sa fiche `5:101`, puis son arrivée (`0686d80e…08`) juste avant la fin de course, et le retirer (`1100+i:0`) avec les autres karts de l'ordinateur. Une course ne finit que quand **tous** les karts sont arrivés. Déclarer l'arrivée sans envoyer la fiche ne suffit pas.
6. **Le personnage et le véhicule annoncés pour ce kart** (`11:100`, `bec30078` puis 10 octets) **doivent rester ceux du joueur parti.** Sinon le jeu qui reste roule encore 60 s, puis quitte (« erreur de communication »).

**Départ avant la course** (vote ou chargement ; `standin.ts`, d'après un vrai jeu qui héberge). L'ordinateur, « Mario », prend la place jusqu'à la fin de la série :

1. Au départ : `11:100` `b8360000007000000000`, une fiche `5:101` presque vide pour `1100+i`, puis `1100+i:1` et `1100+i:0`.
2. Le joueur parti garde sa ligne dans la grille (`2e6d20b3`). Juste avant `9d3dc6f3`, `007c57e9` dit qui conduit à sa place. Les masques de joueurs, eux, ne le comptent plus.
3. Au chargement (après `c80000002800`) : véhicule des karts `1000+i` et `1100+i` sur `11:100`, puis `1000+i:0` et `1100+i:1`. Ensuite ce kart suit celui de l'hôte : prêt (`ebd3756d`), état (`0686d80e`), fiche `5:101`.

**Fiche d'un kart de l'ordinateur** : celle d'un joueur avec 5 bits de plus, `11000`, au bit 29 + 240 de la fiche, ou un bit plus loin si le bit 29 + 240 vaut 1 (forme longue). Les 5 bits de plus se retrouvent dans trois captures ; leur place a été déduite d'une seule, et leur valeur change ensuite en course (`01100`, `11100`…), sens inconnu.

### 4.6 De la room à la course

1. Chaque invité choisit son personnage : son message de kart `0686d80e` passe une deuxième fois. **Les règles envoyées avant sont perdues.**
2. Règles (`11:100` `b8360000` + `c6…`). Réponse « prêt » `…1800`.
3. Propositions `85f2a592`, votes `d249a2be`, résultat `0e823605`, vote clos `17271ccb`. **Le jeu attend aussi un vote de l'hôte.**
4. Grille `2e6d20b3` : une ligne par joueur, dans l'ordre d'arrivée de la course précédente.
5. Chargement : « prêt » `…2800`, chargé `581b0000`/`e9d5e7d7` + masque de l'émetteur, kart prêt `ebd3756d` puis `0686d80e`, `ec10934a`, départ `a51f0000`/`1f3d4be7`. Le chrono part 9,767 s après.
6. Arrivée : `0686d80e` du kart, dernier octet `08`. Fin : `a51f0000`/`9c8f965e`, `02000000`, chrono du premier en ms × 8.
7. Retour sur la piste environ 50 s plus tard, roue libre avec « Prochaine course dans : 60 », puis nouveau vote.
   - Heure limite du vote : dans `85f2a592`, 21 bits au bit 17×8+171, en secondes de l'horloge de la session (maintenant + 30).
   - Minuteur du vote `784b429d` : 20 bits au bit 17×8+35 (images, 1800 = 30 s), puis 26 bits (masque des joueurs). **Le jeu l'ignore dans une room privée**, même répété chaque seconde : aucun compte à rebours sur la carte, chaque vote est attendu sans limite (48 s dans la vraie partie enregistrée). Un résultat envoyé avant le vote d'un joueur fige son jeu.
8. Après la dernière course d'une série : écran « Félicitations ! », retour sur la piste, puis « Veuillez attendre que les règles soient choisies ». **Le jeu attend de nouvelles règles**, pas un vote.

**Étapes de chargement dans le jeu** (`0x34e560` : étape `+0x28`, prêts `+0x30`, attente `+0x90`, chargés `+0xa8`) : 9 attend les joueurs chargés, 14 attend tous les karts (`0x6017a0`, 3 600 images puis erreur), 16 attend les « prêt ».

### 4.7 Circuits et règles

- Circuit = murmur3 (32 bits, graine 0) du nom de sa ligne dans `RSDB/Course` (`InterStageEx1_AToB_A_00`), 195 trajets. Les trois propositions partent du lieu d'arrivée précédent.
- Règles, bits depuis `c6` : 0-2 `110` obligatoire ; 3-4 mode (0 course, 1 ballons, 2 bob-ombs, 3 refusé) ; 7-9 équipes (1 = chacun pour soi, 2 à 4) ; 11-12 IA (0 à 3) ; 14-15 cylindrée (50, 100, 150, miroir) ; 17-25 pause en secondes ; 27-32 nombre de courses ; 36-38 objets (1 normal, 3 explosif). Chasse aux pièces non trouvée.
- **Kart de l'hôte obligatoire** : sans « prêt », le chargement bloque ; sans positions, les invités abandonnent après 25 s. Envoyé en (20000, 0, 20000), il est invisible.

### 4.8 Ce qui se passe en course

- Karts `5:101`, environ 10 fois par seconde : numéro sur 16 bits à +13, position à +46, x, y, z sur 22 bits, `valeur / 128 - 9999`. Horloge de session en ms modulo 100 000, 17 bits au bit 252 ou 253.
- Événements `8:100` : `717e262e` boîte touchée, `22aa5938` objet reçu (3 s après), `208dad7b` objet utilisé, `d85bde04` lancé (supposé).
- Chaque machine calcule ses karts. Avec IA à deux : l'hôte les places paires, l'invité les impaires.
- **Avancée sur le circuit**, dans la fiche `5:101` d'un kart, en bits depuis le début de la fiche de 500 bits (+22 pour la forme de 522 bits ; bits 325 à 330 = `000101` pour reconnaître la forme) : **section** du circuit au bit 467 (7 bits, numéros propres à chaque circuit) et **avancée dans la section** au bit 491 (5 bits, 15 en entrant dans une section, 16 sur la ligne de départ). Le bit 474 (6 bits) vaut 4 une fois la formation de départ quittée. Le jeu classe les karts avec ces valeurs, pas avec la position. Le bit 331 est un compteur dont le sens est inconnu : ce n'est pas l'avancée.
- **Pas trouvé dans le flux** : place, tour, nom de l'objet, pièces, dérapages, coups reçus. La place est donc calculée par le serveur.
- « Resimuler » une course = rejouer les données enregistrées. Relancer le moteur du jeu à partir des touches n'est pas prévu.

## 5. Bugs réglés

| Problème | Cause | Solution |
|---|---|---|
| Le jeu plante en ouvrant « Mode sans fil local » | `nn::ldn::SetProtocol`, nouveau en 1.9.0, absent de Pit Stop | Fonction ajoutée, PR #129 acceptée ; `eboot.bin` relié avec le correctif |
| « 2J sans fil local » : « 2 players need a controller » | Ce mode veut deux manettes sur la console | Utiliser 1J sur chaque machine |
| PC et PS5 ne se voient pas | La PS5 0.5.0 annonce `ps5-0.4.3-79-ge5fd1c03` | `MKW_PORT_VERSION` à la construction |
| Le PC ne voit pas la room de la PS5 | Il cherchait sur la mauvaise carte réseau | `MKW_NET_IFACE` dans `jouer-pc.bat` (pas revérifié en LAN) |
| Room invisible dans la liste | Nom écrit au mauvais endroit | Position corrigée |
| Connexion refusée sans erreur | Suffixe des destinataires manquant | Suffixe ajouté |
| « Recherche de joueurs… » sans fin | `5:100` pris pour une horloge : c'est la liste des participants | `roster.ts` |
| Chargement bloqué, un invité | Accords envoyés avant les annonces, karts décrits avant leur création | Vraie barrière (`objects.ts`) |
| Course sans fin | Message de fin inconnu | Enregistré entre deux jeux : `9c8f965e` |
| Blocage après le vote | Le jeu attend le vote de l'hôte | L'hôte répète un vote, sans le compter |
| Le joueur 2 repart aussitôt | Numéro et versions fixes dans la réponse | Numéro et version de chaque joueur |
| Le joueur 1 ignore le joueur 2 | Compteur d'adresses et version constants | Ils augmentent à chaque entrée ou départ |
| Le joueur 2 reste « jusqu'à la course suivante », numéro 0 | Masques des joueurs à l'ouverture et dans `5:101` | `PLAYER_MASKS`, `setPlayers` |
| Personne ne répond « prêt » | Règles envoyées avant le choix du personnage | Attendre `spawns >= 2` |
| Chargement bloqué 80 s à deux, puis erreur de communication | L'hôte n'annonçait pas au nouvel arrivant les karts déjà là | `objectsOf(…, karts)` annonce tous les karts |
| Course 2 : le joueur 2 vote avec le numéro -1, la course ne démarre pas | Le masque de `9b007d…` est décalé d'un bit en session 2 | Deuxième forme ajoutée (`players.ts`), validée sur deux courses |
| Rien ne se passe après la troisième course | Les jeux attendent de nouvelles règles, l'enregistrement passait à un vote | Retour au début de la série (`SERIES_OVER`) |
| Le circuit affiché n'est pas celui joué, quand personne n'a voté | La 4e proposition (« Aléatoire ») répète la première, le serveur en tirait une autre | Choix aléatoire = première proposition, déjà tirée au sort |
| Un vote pouvait porter un faux numéro de joueur | Le serveur croyait le numéro écrit dans le message | Le vote est attribué à celui qui l'envoie |
| Un joueur part en course : 30 s après, « erreur de communication » chez l'autre | Le serveur ne disait pas où s'arrêtent les messages du joueur parti | `departure.ts` (voir 4.5) |
| Un joueur part en course : la course ne finit jamais chez l'autre, qui roule tout seul après son arrivée puis quitte | Le jeu attend l'arrivée du kart abandonné, que personne ne conduisait | Le serveur le conduit (`room.absent`, `standin.ts`). Témoins en course raccourcie (`HOST_SHORT_RACE`) : elle ne finit pas si le robot n'annonce pas son arrivée, elle finit s'il l'annonce (`BOT_FINISH=25`) |
| Un joueur part ou est exclu pendant le vote : l'autre quitte 30 s après, ou reste 95 s au chargement (étape 14) | Le serveur n'annonçait pas le kart de l'ordinateur au départ, et lui donnait une fiche de joueur, à laquelle il manque 5 bits | `standin.ts`, `asComputer`, `#announceKart`. Les deux corrections ont été essayées ensemble : laquelle suffit n'est pas connu. Vérifié sur PC : l'étape 14 passe aussitôt, la course part 19 s après l'exclusion et la série suivante aussi |
| Un vrai jeu part en course : 60 s après, « erreur de communication » sur la PS5 | Le serveur annonçait toujours le personnage de la partie enregistrée pour le kart repris. Le bot avait justement celui-là : le défaut n'apparaissait pas avec lui | Le serveur retient le choix de chacun (`room.looks`, `lookOf`). Trouvé avec la capture de la PS5 (`ps5-cap/`), reproduit sur PC avec `BOT_LOOK` (sortie 61 s après), corrigé (encore là 125 s après), puis vérifié sur PS5 |
| Introduction bloquée à partir de la course 2, avec un bot | Le bot rejouait l'orientation du kart d'un autre circuit : défaut du bot, pas du serveur | Il copie la fiche entière d'un autre joueur (`copyKart`). Quatre départs sur quatre ensuite ; les vrais jeux n'ont jamais eu ce défaut |
| À partir de la course 2, le signal de départ part deux fois | Le script le rejouait en revenant à `go` | Condition ajoutée dans `#play` ; envoyé une seule fois sur quatre courses |
| À partir de la course 2, le kart de Saga annonce pendant le chargement la section de la course d'avant | `room.section` n'était remis à zéro qu'au départ | Remis à zéro au chargement, avec `goAt` |
| Un joueur reste sans réponse de liste à l'entrée | La liste des joueurs n'était envoyée qu'une fois | Répétée toutes les 0,5 s jusqu'à la réponse |
| Deuxième course : tout se fige sur la carte des circuits quand un joueur ne vote pas | Au bout de 45 s, le serveur annonçait un résultat sans attendre ce vote | Celui qui ne vote pas est exclu après 90 s (`HOST_VOTE`), les autres continuent |
| Un joueur qui revient fait quitter l'autre 35 s après | Après un départ, la liste des joueurs change : champ « avant » égal à la version, et un compteur par joueur (2 octets après `0101`) | `#newList` |
| Un joueur inactif bloquait la room | Aucun délai | Exclu après 90 s au choix du personnage, ou 120 s à une étape. L'exclusion passe par `gate` (`kick`) |
| Personne ne pouvait entrer après la première série | La room restait verrouillée | Elle rouvre 15 s après chaque série, et jusqu'à 60 s s'il manque un joueur. Entrer plus tôt, pendant « Félicitations », est refusé : le jeu affiche « erreur de communication » |
| En course, la place affichée est parfois trop basse, comme si Saga passait devant | Le kart de l'hôte rejouait les sections du circuit enregistré, qui n'est pas celui de la course | Il est gardé au début de la première section, apprise des joueurs au départ (`sectionOf`, `holdAt`). Vérifié à un joueur, d'un bout à l'autre d'une course, et par Hugo sur la PS5 (toujours 1er). Le PC immobile au départ alternait entre 2e et 3e : Saga annonçait 16, comme lui. Saga annonce maintenant 8 ; vérifié avec un joueur très lent dans la première section, pas encore avec un joueur totalement immobile |

**Fausses pistes, à ne pas refaire** : copier `9d3dc6f3` pour chaque invité ; chercher un sens aux 4 octets aléatoires de `1:0` types 00 et 02 ; croire que le masque `5` du jeu 2 est la cause d'un blocage (le joueur 1 était déjà parti) ; soupçonner le costume de l'invité ; croire que la fiche joueur `3c7` de la mémoire (drapeaux à +0xd0) bloque l'étape 14 : elle vaut aussi `3c7` chez l'invité d'un vrai hôte, où tout va bien.

**Test coupé le 31/12** par manque de mémoire (deux jeux, environ 19 Go), réussi ensuite avec `guard.ps1` actif et les courses lancées une par une.

## 6. Défauts connus

- **À éclaircir : trois joueurs.** Avec deux bots, dont un tout juste arrivé, le vrai jeu est resté bloqué puis a été exclu après 120 s. Vu une fois, le 01/01.
- Un joueur ne peut revenir qu'à la réouverture de la room, après la série.
- Un joueur immobile est arrêté par le jeu 30 s après le premier. Le journal l'écrit comme une arrivée, mais la base ne garde pas de résultat pour lui.
- La place calculée par le serveur (`ranking.ts`) pourrait maintenant utiliser la section et l'avancée, plus exactes que les positions.
- « Saga » apparaît dernier dans la liste et prend 1 point.
- La liste des rooms affiche « 1/8 » même avec un invité.
- Après la course, le personnage affiché peut être celui de la partie enregistrée.
- IA et batailles : affichées dans les règles, jamais jouées. `session.jsonl` ne contient pas d'IA.
- Serveur v1 : flux sans authentification (écoute locale seulement), une course par connexion.

## 7. Suite prévue

**A. Finir l'étape 3 sur PC**
1. Commit.

Déjà fait : connexion sans plugins, série à deux, invité seul, deuxième série, tests unitaires des corrections.

**B. PC + PS5** (accord nécessaire) : série complète et départ en course faits. La PS5 a déjà l'`eboot.bin` corrigé, et son `mkw.ini` est passé en `local_wireless = lan` le 31/12 (script `ps5-online/set_lan.py`). L'hôte répond sur le réseau de la console. À revoir : la place d'un joueur immobile au départ. L'hôte ne s'inscrit pas encore dans un lobby, donc le mode `online` ne le trouve pas.

**C. Solidité** : départ et retour d'un joueur, délai sur les inactifs, plus de deux joueurs (le bot à compléter, le PC ne tient pas trois jeux), comparaison des chronos, place en course.

**D. saga** (accord nécessaire) : `gate` sous Linux, conteneur, copie de `data/` à part, inscription au lobby, `host.ts` et `server.ts` réunis, plusieurs rooms (aujourd'hui une par processus et par port).

**Passage à Pit Stop 0.5.1** (après A, pour ne changer qu'une chose à la fois)
- Le PC et la PS5 utilisent encore la 0.5.0 corrigée. La 0.5.1 rend notre `eboot.bin` relié inutile.
- PC, PS5 et `data/host/build.json` doivent changer ensemble : des versions différentes ne se voient pas. Relever la version que la 0.5.1 annonce vraiment ; pour la 0.5.0, ce n'était pas le nom de la version.
- `gate/pitstop/` n'a pas à changer : dans `runtime/net`, seul notre correctif diffère depuis la 0.5.0 (vérifié sur `main` le 31/12).
- Refaire une course complète. L'installation sur PS5 demande un accord.

**E. Service** : comptes liés à la console par un code court, Elo, saisons, versus, matchmaking, site public derrière Caddy, authentification.

**F. Émulateur** (autorisé une fois le serveur fonctionnel ; règles dans `CLAUDE.md`)
1. Page « Serveurs » : liste des rooms, choix, connexion, sans modifier `mkw.ini` à la main.
2. Compte : lien avec le site par un code court, pseudo.
3. Classement général, résultats récents et fiche du joueur, lus sur le serveur.
4. Interface du jeu : résultats et points après la course, kart « Saga » caché de la liste.
- Les pages 1 à 3 semblent possibles avec l'extension `ui` des plugins, sans toucher au cœur de l'émulateur. À confirmer par un essai. Le point 4 touche au jeu lui-même : faisabilité inconnue.
- Le serveur doit d'abord offrir une API pour les rooms, les comptes et le classement.
- Pas de PR officielle pour ces fonctions : le projet les refuse.

**G. Données** : nom des objets, tours, pièces, coups, dérapages. Puis IA, équipes, batailles.

**À côté** : scintillement ([#130](https://github.com/exploitizm/mkw-pit-stop/issues/130) signale le même genre de problème sur les circuits de neige et de désert, inexpliqué en 0.5.1 ; piste principale non prouvée : textures ASTC remplacées quand le budget par image est dépassé) ; versionner `mkw-ranked` sans captures, clés ni jeu.

**À décider par Hugo** : classement entre amis ou public (conseil : amis d'abord) ; suppression de l'ancienne copie `mkw-ranked/server/master`.

## 8. État des machines

- **PC** : jeux de test et hôte fermés le 31/12. `game-pc` intact.
- **PS5** : depuis le 01/01, version de capture (`mkw-ranked/ps5-cap/`) : elle envoie en direct ses journaux et ses paquets au PC (TCP 11475, `recevoir.mjs`) et les écrit aussi dans `logs/net-*.cap` sur la console. Version corrigée normale à côté en `.fix` ; pour y revenir : `deploy_cap.py back`, jeu fermé. Originaux à côté en `.orig` et dans `ps5-backup/`. `mkw.ini` de test (`local_wireless = lan`, `standin_magenta` et `trace` pour le scintillement), version précédente (lobby de saga) à côté en `mkw.ini.online`. Retour à la normale : remettre les `.orig` et supprimer ces deux `mkw.ini`, qui n'existaient pas au départ.
- **saga** : seulement le lobby de test (`~/mkw-test/lobby`, conteneur `mkw-test-lobby-1`, UDP 11461). Retrait : `docker compose down` dans ce dossier. L'hôte sans jeu n'y est pas installé.

## 9. Dates

- **30/12** : jeu installé, version PC, correctif du sans fil, PR #129, lobby sur saga, première course PS5 + PC. Lecture du protocole, serveur v1. Choix de l'hôte sans jeu. Première course sans jeu hôte, puis règles, vote et classement par le serveur. Création de `mkwo`.
- **31/12** : deux joueurs. Première course complète à deux, correction pour la course 2, puis série complète de trois courses à deux et deuxième série à un invité. PR #129 acceptée, sortie de `ps5-0.5.1`.
- **01/01** : première série complète PS5 + PC, bot réparé, capture des paquets sur la PS5, cause du départ en course trouvée.
