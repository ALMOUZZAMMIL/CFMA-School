# Installer l’application dans une école

Ce guide s’adresse à la personne qui installe l’application sur l’ordinateur de l’école.
L’installation se fait **une seule fois** : ensuite, l’application se met à jour toute seule
quand l’ordinateur est connecté à internet.

(The English guide, which also explains how the developer publishes new versions, is
[installing-and-updating.md](installing-and-updating.md).)

## 1. Choisir l’ordinateur

Prenez l’ordinateur de l’école qui reste allumé pendant la journée et qui est relié au réseau
de l’école (par câble si possible). Les enseignants et les parents ouvriront l’application depuis
leurs téléphones et ordinateurs en passant par lui.

## 2. Télécharger l’installateur

Sur la page **Releases** du projet, dernière version, téléchargez le fichier qui correspond à
l’ordinateur :

| Ordinateur | Fichier |
|---|---|
| Windows 10 ou 11 | `CSMA-School-Setup-<version>-windows-x64.exe` |
| Mac avec puce Apple (M1, M2, M3…) | `CSMA-School-Setup-<version>-macos-arm64.pkg` |
| Mac avec processeur Intel | `CSMA-School-Setup-<version>-macos-x64.pkg` |
| Ubuntu, Debian, Linux Mint | `CSMA-School-Setup-<version>-linux-x64.deb` |
| Autre Linux (avec systemd) | `CSMA-School-Setup-<version>-linux-x64.tar.gz` |

(Sur Mac : menu Pomme > À propos de ce Mac. « Puce Apple M… » = puce Apple ; « Processeur
Intel » = Intel.)

Rien d’autre n’est à installer avant : chaque installateur contient tout ce qu’il faut.

## 3. Lancer l’installation

- **Windows :** clic droit sur le fichier > **Exécuter en tant qu’administrateur**. Si une
  fenêtre bleue indique *« Windows a protégé votre ordinateur »*, cliquez sur
  **Informations complémentaires**, puis **Exécuter quand même**.
- **Mac :** double-cliquez sur le fichier. Si macOS indique qu’il *ne peut pas vérifier* le
  fichier, cliquez sur **OK**, ouvrez **Réglages Système > Confidentialité et sécurité**,
  descendez et cliquez sur **Ouvrir quand même** à côté du nom de l’installateur, puis
  double-cliquez à nouveau. Saisissez le mot de passe du Mac si demandé.
- **Ubuntu / Debian :** double-cliquez sur le fichier `.deb` puis **Installer**, ou dans un
  terminal : `sudo apt install ./CSMA-School-Setup-<version>-linux-x64.deb`
- **Autre Linux :** `tar -xzf CSMA-School-Setup-<version>-linux-x64.tar.gz` puis
  `sudo ./csma-school-setup-<version>/install.sh`

L’installation dure environ une minute. À la fin, l’application fonctionne.

## 4. Ouvrir l’application et créer le compte administrateur

Ouvrez **CSMA School** depuis le bureau (Windows), le dossier Applications ou le Launchpad (Mac),
ou le menu des applications (Linux). Elle s’ouvre dans sa propre fenêtre.

La première fois, elle demande de **créer le compte administrateur** : nom complet, nom
d’utilisateur et mot de passe. Cette page n’apparaît que sur cet ordinateur, et seulement tant
qu’aucun compte n’existe. Allez ensuite dans **Administration > Paramètres** pour saisir les
informations de l’école.

## 5. Les autres ordinateurs et les téléphones

À la fin de l’installation, l’adresse sur le réseau de l’école est affichée, par exemple
`http://192.168.1.20:3000`. Ouvrez-la dans n’importe quel navigateur relié au même réseau.

Conseil : demandez à la personne qui gère la box internet de l’école de donner une adresse fixe
à cet ordinateur, pour que l’adresse ne change jamais.

## Au quotidien

- L’application démarre toute seule avec l’ordinateur, même avant que quelqu’un ne s’y connecte.
- Elle se met à jour toute seule quand l’ordinateur est connecté à internet : le soir, la nuit,
  ou juste après le démarrage. Avant chaque mise à jour, une copie vérifiée des données est
  faite ; si la nouvelle version ne fonctionne pas correctement, l’ancienne revient
  automatiquement avec les données telles qu’elles étaient.
- **Administration > Mises à jour** indique la version utilisée, la dernière vérification, les
  nouveautés, et propose les boutons **Vérifier maintenant** et **Installer maintenant**.

## Où se trouvent les fichiers

| Windows | Mac | Linux |
|---|---|---|
| `C:\ProgramData\CSMA School` | `/Library/Application Support/CSMA School` | `/opt/csma-school` |

Dans ce dossier : `data/` (la base de données), `backups/` (les sauvegardes), `.env` (réglages),
`logs/school.log` (ce qui s’est passé, le plus récent à la fin).

Copiez régulièrement le dossier `backups` sur une clé USB ou un autre ordinateur : une copie sur
le même disque ne protège pas d’une panne de disque ou d’un vol.

## Désinstaller

- **Windows :** Paramètres > Applications > CSMA School > Désinstaller.
- **Mac :** dans le Terminal :
  `sudo "/Library/Application Support/CSMA School/runtime/node" "/Library/Application Support/CSMA School/setup.js" uninstall`
- **Ubuntu / Debian :** `sudo apt remove csma-school`

La désinstallation **garde les données et les sauvegardes de l’école**. Une nouvelle installation
les reprend telles quelles.
