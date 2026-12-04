# ZKTeco K40 Pro : installation pas à pas

*English version: [k40-step-by-step.md](k40-step-by-step.md)*

Ce guide est fait pour un débutant. Faites d'abord la **partie 1** : elle fait fonctionner la
pointeuse seule, sans ordinateur. Quand cela marche, faites la **partie 2**, qui la relie au
portail de l'école.

Les mots utilisés :

- **Pointeuse** : le boîtier ZKTeco K40 Pro au mur. (Les mêmes étapes valent pour le K40 simple.)
- **Portail** : notre système scolaire (le site où enseignants et administrateurs se connectent).
- **Ordinateur de l'école** : le PC du bureau qui fait tourner le portail. La pointeuse lui envoie
  les pointages.
- **ID utilisateur** : le numéro que la pointeuse donne à chaque personne (par exemple `101`).
  Le portail l'appelle **numéro du personnel**.

Les noms des menus peuvent varier un peu selon la version (par exemple *Comm.* ou
*Communication*), et selon la langue choisie sur la pointeuse. Cherchez le nom le plus proche.

> **À vérifier d'abord, si possible avant de payer :** sur le K40 Pro, l'envoi par le réseau
> (appelé **ADMS** ou **Paramètres serveur cloud** / *Cloud Server Setting*) est une *option* :
> certains appareils l'ont, d'autres non. Ouvrez **Menu → Comm.** et cherchez
> **Cloud Server Setting** (ou **ADMS**). S'il est là, la pointeuse peut envoyer les pointages au
> portail toute seule (étape 8). Sinon, demandez au vendeur de l'activer ou de mettre à jour le
> logiciel interne ; à défaut, la pointeuse s'utilise quand même entièrement avec une clé USB,
> simplement pas en direct.

---

## Partie 1 : faire fonctionner la pointeuse seule

### 1. Le branchement

1. Fixez la pointeuse à hauteur de poitrine dans le bureau, à l'abri du soleil et de la pluie.
2. Branchez l'adaptateur fourni (12 V). L'écran s'allume.
3. Le K40 Pro a une batterie intégrée (environ 4 à 5 heures en cas de coupure, selon les
   vendeurs). Laissez-le branché pour que la batterie reste chargée.

### 2. La langue, la date et l'heure

1. Appuyez sur **M/OK** pour ouvrir le menu.
2. **System → Date Time** (*Système → Date/Heure*). Réglez la date du jour et l'heure exacte
   (heure du Cameroun), au format 24 heures si proposé.
3. Pour le français : **System → Language** (parfois *Personalize → Language*). La pointeuse
   redémarre.

L'heure est importante : le portail utilise l'heure de la pointeuse pour savoir si un enseignant
était à l'heure.

### 3. Créer d'abord deux administrateurs

Avant tout, enregistrez **deux** personnes avec le rôle **Super Admin** (par exemple le principal
et le censeur). Ensuite, le menu ne s'ouvre qu'avec le doigt d'un administrateur. Avec deux
administrateurs, vous n'êtes pas bloqué si l'un est absent.

1. **User Mgt. → New User** (*Gestion utilisateurs → Nouvel utilisateur*).
2. **User ID** : donnez aux administrateurs des numéros qu'aucun enseignant n'aura, par exemple
   `1` et `2`.
3. **User Role** : *Super Admin*.
4. **Fingerprint** (*Empreinte*) : posez le même doigt **3 fois** quand on vous le demande. Puis
   enregistrez un deuxième doigt (utile si un doigt est blessé ou sale).
5. **M/OK** pour enregistrer. Faites de même pour le deuxième administrateur.

### 4. Enregistrer chaque enseignant

> **Plus simple, une fois la partie 2 faite :** inutile de saisir les enseignants sur le lecteur.
> Dans le portail, **Configuration du lecteur → Numéros du personnel**, cliquez sur **Donner les
> numéros automatiquement** : chaque enseignant reçoit un numéro et est envoyé au lecteur tout seul.
> Ensuite, l’enseignant devant le lecteur, cliquez sur **Enregistrer l’empreinte** à côté de son
> nom : le lecteur demande son doigt (3 appuis). Si le micrologiciel de votre lecteur n’affiche pas
> cette demande, suivez les étapes ci-dessous avec le numéro affiché par le portail.

À faire avec chaque enseignant présent.

1. **User Mgt. → New User**.
2. **User ID** : un numéro simple par enseignant (9 chiffres au plus), **noté sur une liste**
   (nom et numéro). Exemple : M. Abena = `101`, Mme Ngo = `102`, etc. Vous taperez les mêmes
   numéros dans le portail à la partie 2.
3. **Name** (*Nom*) : facultatif (le clavier est lent ; c'est le numéro qui compte).
4. **User Role** : *Normal User* (*Utilisateur normal*).
5. **Fingerprint** : 3 fois le même doigt, puis un deuxième doigt.
6. Enregistrez.

Conseil : demandez de poser le **milieu** du doigt bien à plat, pas le bout.

### 5. Tester un pointage

1. Quittez le menu (**ESC** jusqu'à voir l'horloge).
2. L'enseignant pose son doigt. La pointeuse dit **« Merci »** (*Thank you* / *Vérifié*) et
   affiche son ID utilisateur.
3. Vérifiez l'enregistrement : **Attendance Search** (*Recherche pointages*) → l'ID → aujourd'hui.
   L'heure du pointage doit apparaître.

Si la pointeuse dit « Veuillez réessayer », réenregistrez ce doigt ou utilisez le deuxième doigt.

**Quand l'étape 5 marche, la partie 1 est terminée.** La pointeuse garde déjà chaque pointage en
mémoire, même avant d'être reliée à quoi que ce soit.

---

## Partie 2 : relier la pointeuse au portail

### Ce qu'il faut

- Le portail qui tourne sur l'**ordinateur de l'école** (pas dans Codespace, voir l'encadré).
- La pointeuse et l'ordinateur sur le **même réseau** : branchés au même routeur ou switch
  (la pointeuse avec un câble réseau).

> **Pourquoi pas Codespace ?** Codespace tourne sur un ordinateur sur Internet, loin de l'école.
> La pointeuse ne peut envoyer ses pointages qu'à un ordinateur qu'elle atteint sur le réseau de
> l'école. Tant que vous utilisez Codespace, entraînez-vous avec *Essayer sans pointeuse* et avec
> le **fichier USB** (voir *Avec une clé USB*), qui marche partout puisque c'est vous qui envoyez
> le fichier.

### 6. Donner des adresses fixes à la pointeuse et à l'ordinateur

Chaque appareil du réseau a une adresse, comme `192.168.1.10`. La pointeuse doit toujours
trouver l'ordinateur de l'école à la même adresse.

1. Sur l'ordinateur (Windows), ouvrez l'*Invite de commandes* et tapez `ipconfig`. Notez
   l'**Adresse IPv4**, par exemple `192.168.1.10`, et la **Passerelle par défaut** (le routeur,
   par exemple `192.168.1.1`).
2. Demandez à la personne qui gère le routeur de **réserver** cette adresse pour l'ordinateur,
   pour qu'elle ne change jamais (menu du routeur : *Réservation DHCP* ou *Bail statique*).
3. Sur la pointeuse : **Comm. → Ethernet** (ou *Réseau*) :
   - **DHCP** : désactivé.
   - **IP Address** : une adresse libre de la même famille que l'ordinateur, par exemple
     `192.168.1.201`.
   - **Subnet Mask** (*Masque*) : `255.255.255.0`.
   - **Gateway** (*Passerelle*) : l'adresse du routeur, par exemple `192.168.1.1`.
   - Laissez **TCP COMM. Port** à `4370` : le portail ne l'utilise pas.
4. Vérifiez : sur l'ordinateur, dans l'Invite de commandes, tapez `ping 192.168.1.201`. Vous
   devez voir « Réponse de 192.168.1.201 ». Si vous voyez « Délai d'attente dépassé », vérifiez
   le câble et les adresses.

### 7. Lancer le portail sur l'ordinateur de l'école

1. Installez le portail comme indiqué dans le README, section **Real installation**, puis
   `npm start`.
2. Autorisez-le dans le pare-feu Windows. Quand Windows pose la question pour Node.js, cochez
   **Réseaux privés** et cliquez *Autoriser*. S'il n'a rien demandé, ouvrez l'Invite de commandes
   **en tant qu'administrateur** et tapez :

   ```
   netsh advfirewall firewall add rule name="School portal" dir=in action=allow protocol=TCP localport=3000
   ```

3. Vérifiez depuis un autre appareil sur le Wi-Fi de l'école (un téléphone) : ouvrez
   `http://192.168.1.10:3000` (l'adresse de votre ordinateur). Si la page du portail s'ouvre, la
   pointeuse l'atteindra aussi.

### 8. Indiquer à la pointeuse où envoyer les pointages

1. Sur la pointeuse : **Comm. → Cloud Server Setting** (parfois *ADMS*).
2. **Server Mode** : *ADMS* (si demandé).
3. **Enable Domain Name** (*Nom de domaine*) : désactivé.
4. **Server Address** : l'adresse de l'ordinateur de l'école, par exemple `192.168.1.10`.
5. **Server Port** : `3000`.
6. **Enable Proxy Server** : désactivé.
7. **HTTPS** (si affiché) : **désactivé**. Le portail sur l'ordinateur de l'école utilise le HTTP
   simple ; avec HTTPS activé, les pointages n'arrivent jamais.
8. Enregistrez, puis redémarrez la pointeuse (éteindre et rallumer).

**Pas de menu *Cloud Server Setting* ?** L'ADMS est une option sur le K40 Pro. Demandez au vendeur
de l'activer ou de mettre à jour le logiciel interne. En attendant, sautez les étapes 8 et 9 et
utilisez la clé USB chaque jour (voir *Avec une clé USB*, plus bas) ; faites l'étape 10 normalement.

### 9. Approuver la pointeuse dans le portail

1. Connectez-vous au portail comme administrateur. Menu **Pointeuse**, puis l'onglet
   **Réglages de la pointeuse**.
2. En moins d'une minute, sous **Pointeuses**, l'appareil apparaît « En attente d'approbation ».
3. Vérifiez que le numéro de série correspond à l'étiquette au dos (aussi visible sur la
   pointeuse dans **System Info → Device Info**). Cliquez **Approuver**.
4. Facultatif mais plus sûr : tapez l'adresse de la pointeuse (`192.168.1.201`) dans
   **Seulement depuis l'adresse**. Ainsi, aucun autre appareil ne peut se faire passer pour elle.

### 10. Taper les numéros du personnel dans le portail

(Inutile si vous avez utilisé **Donner les numéros automatiquement** dans le portail : les numéros
y sont déjà, et déjà sur le lecteur.)

1. Toujours dans **Réglages de la pointeuse**, section **Numéros du personnel**.
2. À côté de chaque enseignant, tapez l'**ID utilisateur** de votre liste de l'étape 4
   (`101`, `102`...). Enregistrez.
3. Les pointages reçus avant que vous tapiez un numéro ne sont pas perdus : ils apparaissent sous
   *Pointages reçus avec des numéros qu'aucun enseignant n'a encore*, et sont attribués à
   l'enseignant dès que vous tapez son numéro.

**Administration.** Le personnel de l'administration pointe à l'arrivée et au départ ; c'est
compté à part des cours, jamais comme heures d'enseignement.

- Personnel qui n'enseigne pas : dans **Comptes**, créez un compte avec le rôle *Administrateur*
  ou *Intendant* (désactivez-le s'il ne doit pas se connecter). Il apparaît dans **Numéros du
  personnel** après les enseignants.
- Enseignant qui travaille aussi à l'administration : cochez **Administration** à côté de son
  nom dans **Numéros du personnel**. Ses cours restent comme d'habitude ; son arrivée et son
  départ à l'administration sont aussi comptés.

Donnez-leur un numéro et enregistrez leur empreinte de la même façon. Le mois s'affiche dans
l'onglet **Présence à l'administration**.

### 11. Tester toute la chaîne

1. Un enseignant pointe.
2. En quelques secondes, dans le portail : menu **Pointeuse** (calendrier des classes), son cours
   passe à **En classe**. L'enseignant voit le pointage dans **Mes pointages**.
3. Après le cours, il pointe de nouveau : le cours passe à **Terminé**.

Si rien n'apparaît, voir *Problèmes* plus bas.

### 12. Verrouiller la pointeuse

Seuls les deux Super Admins doivent pouvoir ouvrir le menu (l'étape 3 s'en charge). Les
enseignants ne doivent pas pouvoir changer l'heure ni enregistrer d'autres doigts.

---

## Avec une clé USB (à la place, ou en secours)

À utiliser sans réseau, quand le menu *Cloud Server* manque, ou tant que le portail tourne dans
Codespace.

1. Branchez une clé USB sur la pointeuse.
2. **USB Manager → Download → Attendance Data** (*Gestion USB → Télécharger → Données de
   pointage*). Attendez « Téléchargement terminé ».
3. Sur l'ordinateur, la clé contient un fichier nommé par exemple `1_attlog.dat`.
4. Dans le portail : **Réglages de la pointeuse → Charger un fichier USB**, choisissez le
   fichier et envoyez.

Envoyer deux fois le même fichier ne pose pas de problème : les pointages déjà reçus sont
ignorés. Une école qui n'utilise que la clé USB n'a pas besoin des étapes 8 et 9 : le premier
fichier envoyé active le suivi par pointeuse à partir de ce jour. Faites l'étape 10 normalement.
Avec la clé USB, le portail n'est à jour qu'après chaque envoi : envoyez au moins une fois par
jour (par exemple après le dernier cours).

---

## Chaque jour / chaque mois

- **Chaque jour** : regardez le calendrier des classes. La page de réglages vous prévient si
  l'horloge de la pointeuse avance.
- **Chaque mois** : vérifiez la date et l'heure de la pointeuse, surtout après une longue coupure.
- **Un enseignant part** : supprimez-le sur la pointeuse (**User Mgt. → All Users → choisir →
  Delete**) et effacez son numéro dans le portail.
- **Nouvel enseignant** : enregistrez-le (étape 4) et tapez son numéro (étape 10).

## Problèmes

| Ce que vous voyez | Ce qu'il faut vérifier |
| --- | --- |
| La pointeuse n'apparaît jamais sous *Pointeuses* | Le portail tourne-t-il ? Le `ping` marche-t-il (étape 6) ? Le test au téléphone marche-t-il (étape 7, pare-feu) ? L'adresse et le port sont-ils justes, et HTTPS désactivé (étape 8) ? Redémarrez la pointeuse. |
| Elle est apparue une fois, puis *Dernier contact* ne bouge plus | L'ordinateur a changé d'adresse (réservez-la, étape 6) ou s'est mis en veille (mettez la *Veille* de Windows sur *Jamais*). |
| Les pointages arrivent mais sont sous *Pointages sans cours* | Le numéro de l'enseignant n'est pas saisi (étape 10), ou le pointage est en dehors de tout cours de l'emploi du temps. |
| Des cours sont marqués en retard alors que l'enseignant était à l'heure | L'horloge de la pointeuse est fausse : corrigez-la (étape 2). |
| « Veuillez réessayer » pour un enseignant | Réenregistrez le doigt ou utilisez le deuxième doigt. Nettoyez le capteur avec un chiffon sec. |
| Plus accès au menu | Utilisez le deuxième administrateur. Si les deux sont partis, le vendeur peut réinitialiser la pointeuse. |

## Vie privée

Les empreintes restent dans la pointeuse. Le portail reçoit seulement « numéro 102 a pointé à
07:28 ». Les pointages ne peuvent être ni modifiés ni supprimés dans le portail ; une erreur se
corrige par une demande de correction qu'un administrateur approuve avec un motif.

Pour les règles de correspondance (retard, départ anticipé, pas de pointage de retour...), voir
[fingerprint-scanner.md](fingerprint-scanner.md) (en anglais).
