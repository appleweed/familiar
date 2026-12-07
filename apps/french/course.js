// The course: what is taught, in what order. Only content lives here; tutor.js decides how a
// lesson runs and when a phrase comes back for review.
//
// A lesson teaches a handful of phrases toward one thing the learner will be able to do.
//   goal      what they can do after it, shown on screen and told to the tutor
//   note      a short point of grammar or custom, as light Markdown; the tutor shows it in a panel
//   items     the phrases: id (never reuse or change one: progress is saved under it), fr, en,
//             and an optional tip for the tutor on what to listen for or explain
//   roleplay  a scene to act out at the end, using the lesson's phrases
//
// To teach another language, copy this folder and replace this file, then change the language
// in app.json and in app.js (docs/apps.md lists the places).

export const COURSE = {
  language: 'French',
  code: 'fr',
  level: 'Beginner (toward CEFR A1)',
  units: [
    {
      title: 'Bonjour',
      about: 'Meeting someone',
      lessons: [
        {
          title: 'Hello and goodbye',
          goal: 'Greet someone and say goodbye at any time of day.',
          note: '## Greetings\n- **Bonjour** works all day, with anyone.\n- **Bonsoir** takes over in the evening.\n- **Salut** is for friends, and means both hi and bye.\n\nThe final consonant is usually silent: *salut* ends on the **u** sound.',
          items: [
            { id: 'bonjour', fr: 'Bonjour', en: 'Hello / Good morning' },
            { id: 'bonsoir', fr: 'Bonsoir', en: 'Good evening' },
            { id: 'salut', fr: 'Salut', en: 'Hi (to a friend)', tip: 'The t is silent.' },
            { id: 'au-revoir', fr: 'Au revoir', en: 'Goodbye' },
            { id: 'a-bientot', fr: 'À bientôt', en: 'See you soon' },
          ],
          roleplay: {
            scene: 'You pass a neighbour in the stairwell in the morning, and again in the evening.',
            goals: ['Greet them in the morning', 'Greet them in the evening', 'Say goodbye and that you will see them soon'],
          },
        },
        {
          title: 'Being polite',
          goal: 'Say please, thank you and excuse me.',
          note: '## Vous and tu\nFrench has two words for *you*.\n- **vous** with strangers, in shops, with anyone older\n- **tu** with friends, family and children\n\n*S\'il vous plaît* is the polite please. With a friend it becomes *s\'il te plaît*.',
          items: [
            { id: 'oui', fr: 'Oui', en: 'Yes' },
            { id: 'non', fr: 'Non', en: 'No', tip: 'A nasal vowel: the n is not sounded, the air goes through the nose.' },
            { id: 'svp', fr: "S'il vous plaît", en: 'Please' },
            { id: 'merci', fr: 'Merci', en: 'Thank you' },
            { id: 'de-rien', fr: 'De rien', en: "You're welcome" },
            { id: 'excusez-moi', fr: 'Excusez-moi', en: 'Excuse me' },
          ],
          roleplay: {
            scene: 'You need to get past someone on a crowded tram, and they let you through.',
            goals: ['Get their attention politely', 'Thank them', 'Answer when they thank you for something in return'],
          },
        },
        {
          title: 'How are you?',
          goal: 'Ask how someone is and answer the same question.',
          note: '## Ça va\n**Ça va** is both the question and the answer.\n- *Ça va ?* How are you?\n- *Ça va.* I am fine.\n\nThe **ç** sounds like an s. To turn the question back, add *Et vous ?* (or *Et toi ?* to a friend).',
          items: [
            { id: 'comment-ca-va', fr: 'Comment ça va ?', en: 'How are you?' },
            { id: 'ca-va-bien', fr: 'Ça va bien', en: 'I am well' },
            { id: 'tres-bien-merci', fr: 'Très bien, merci', en: 'Very well, thank you' },
            { id: 'pas-mal', fr: 'Pas mal', en: 'Not bad' },
            { id: 'et-vous', fr: 'Et vous ?', en: 'And you?' },
          ],
          roleplay: {
            scene: 'You meet a colleague at the coffee machine on Monday morning.',
            goals: ['Greet them and ask how they are', 'Answer when they ask you', 'Say goodbye'],
          },
        },
      ],
    },
    {
      title: 'Je me présente',
      about: 'Saying who you are',
      lessons: [
        {
          title: 'Names',
          goal: 'Say your name and ask someone theirs.',
          note: "## Je m'appelle\nWord for word it is *I call myself*.\n- *Je m'appelle Marie.*\n- *Comment vous appelez-vous ?* (polite)\n- *Comment tu t'appelles ?* (to a friend)\n\n**Enchanté** is what you say on being introduced. A woman writes it *enchantée*; it sounds the same.",
          items: [
            { id: 'je-mappelle', fr: "Je m'appelle …", en: 'My name is … (your own name)' },
            { id: 'comment-vous-appelez', fr: 'Comment vous appelez-vous ?', en: 'What is your name? (polite)' },
            { id: 'comment-tu-tappelles', fr: "Comment tu t'appelles ?", en: 'What is your name? (to a friend)' },
            { id: 'enchante', fr: 'Enchanté', en: 'Pleased to meet you' },
            { id: 'moi-cest', fr: "Moi, c'est …", en: "I'm … (casual, your own name)" },
          ],
          roleplay: {
            scene: 'You are at a dinner and the person next to you turns to say hello.',
            goals: ['Greet them and give your name', 'Ask their name', 'Say you are pleased to meet them'],
          },
        },
        {
          title: 'Where you are from',
          goal: 'Say where you come from and where you live.',
          note: "## De and à\n- **de** is *from*: *Je viens de Londres.*\n- **à** is *in* or *at* a town: *J'habite à Paris.*\n\nBefore a vowel, *de* shortens: *Je viens d'Italie.* The **h** of *habite* is silent, so *je* shortens too: *j'habite*.",
          items: [
            { id: 'je-viens-de', fr: 'Je viens de …', en: 'I come from … (your town or country)' },
            { id: 'jhabite-a', fr: "J'habite à …", en: 'I live in … (your town)' },
            { id: 'dou-venez-vous', fr: "D'où venez-vous ?", en: 'Where do you come from?' },
            { id: 'ou-habitez-vous', fr: 'Où habitez-vous ?', en: 'Where do you live?' },
            { id: 'cest-ou', fr: "C'est où ?", en: 'Where is that?' },
          ],
          roleplay: {
            scene: 'On a train, the passenger opposite starts a conversation.',
            goals: ['Say where you come from', 'Say where you live', 'Ask them the same'],
          },
        },
        {
          title: 'Languages',
          goal: 'Say what you speak, and ask for help when you do not understand.',
          note: "## Ne … pas\nTo say *not*, put **ne** before the verb and **pas** after it.\n- *Je comprends.* I understand.\n- *Je **ne** comprends **pas**.* I do not understand.\n\nThese are the most useful sentences a beginner has. Use them.",
          items: [
            { id: 'je-parle-anglais', fr: 'Je parle anglais', en: 'I speak English' },
            { id: 'un-peu-francais', fr: 'Je parle un peu français', en: 'I speak a little French' },
            { id: 'parlez-vous-anglais', fr: 'Parlez-vous anglais ?', en: 'Do you speak English?' },
            { id: 'je-ne-comprends-pas', fr: 'Je ne comprends pas', en: 'I do not understand' },
            { id: 'pouvez-vous-repeter', fr: "Pouvez-vous répéter, s'il vous plaît ?", en: 'Can you repeat that, please?' },
          ],
          roleplay: {
            scene: 'Someone stops you in the street and asks something very quickly in French.',
            goals: ['Say you do not understand', 'Ask them to repeat', 'Say you speak a little French, and ask if they speak English'],
          },
        },
      ],
    },
    {
      title: 'Au café',
      about: 'Ordering and paying',
      lessons: [
        {
          title: 'Ordering',
          goal: 'Order a drink and something to eat.',
          note: '## Un and une\nEvery French noun is masculine or feminine, and the word for *a* shows which.\n- **un** café, **un** thé, **un** croissant\n- **une** baguette, **une** eau\n\n**Je voudrais** (*I would like*) is the polite way to ask for anything.',
          items: [
            { id: 'un-cafe-svp', fr: "Un café, s'il vous plaît", en: 'A coffee, please' },
            { id: 'je-voudrais-un-the', fr: 'Je voudrais un thé', en: 'I would like a tea' },
            { id: 'un-croissant', fr: 'Un croissant', en: 'A croissant', tip: 'The t is silent and the last vowel is nasal.' },
            { id: 'une-baguette', fr: 'Une baguette', en: 'A baguette' },
            { id: 'un-verre-deau', fr: "Un verre d'eau", en: 'A glass of water' },
          ],
          roleplay: {
            scene: 'You sit down at a café terrace and the waiter comes over.',
            goals: ['Greet the waiter', 'Order a drink', 'Order something to eat, politely'],
          },
        },
        {
          title: 'Numbers to ten',
          goal: 'Count to ten and ask for more than one of something.',
          note: '## One to ten\n| | | | |\n|---|---|---|---|\n| 1 un | 2 deux | 3 trois | 4 quatre |\n| 5 cinq | 6 six | 7 sept | 8 huit |\n| 9 neuf | 10 dix | | |\n\nThe final **x** of *deux*, *six* and *dix* and the **p** of *sept* are silent or soft: listen and copy.',
          items: [
            { id: 'un-deux-trois', fr: 'Un, deux, trois', en: 'One, two, three' },
            { id: 'quatre-cinq-six', fr: 'Quatre, cinq, six', en: 'Four, five, six' },
            { id: 'sept-huit-neuf-dix', fr: 'Sept, huit, neuf, dix', en: 'Seven, eight, nine, ten' },
            { id: 'deux-cafes-svp', fr: "Deux cafés, s'il vous plaît", en: 'Two coffees, please' },
            { id: 'cest-combien', fr: "C'est combien ?", en: 'How much is it?' },
          ],
          roleplay: {
            scene: 'You are at the bakery counter buying breakfast for four people.',
            goals: ['Ask for several of something, with a number', 'Ask how much it is', 'Count out loud to ten when the baker asks you to show off'],
          },
        },
        {
          title: 'Paying',
          goal: 'Ask for the bill, understand the price and finish politely.',
          note: "## At the till\n- **L'addition** is the bill in a café or restaurant.\n- **Ça fait …** is how a price is announced: *Ça fait cinq euros.*\n- **Voilà** as you hand something over: *here you are*.\n\n*Avec* is with, *sans* is without.",
          items: [
            { id: 'laddition-svp', fr: "L'addition, s'il vous plaît", en: 'The bill, please' },
            { id: 'ca-fait-cinq-euros', fr: 'Ça fait cinq euros', en: 'That comes to five euros' },
            { id: 'voila', fr: 'Voilà', en: 'Here you are' },
            { id: 'avec-du-lait', fr: 'Avec du lait', en: 'With milk' },
            { id: 'sans-sucre', fr: 'Sans sucre', en: 'Without sugar' },
            { id: 'cest-tout-merci', fr: "C'est tout, merci", en: 'That is all, thank you' },
          ],
          roleplay: {
            scene: 'You have finished your coffee and want to pay and leave.',
            goals: ['Ask for the bill', 'Hand over the money with the right word', 'Thank the waiter and say goodbye'],
          },
        },
      ],
    },
    {
      title: 'La famille',
      about: 'The people around you',
      lessons: [
        {
          title: 'Family',
          goal: 'Say who is in your family.',
          note: "## Mon, ma\n*My* changes with the noun, not with you.\n- **mon** père, **mon** frère (masculine)\n- **ma** mère, **ma** sœur (feminine)\n\n**J'ai** is *I have*. To say you have none: *Je n'ai pas de frère.*",
          items: [
            { id: 'jai-un-frere', fr: "J'ai un frère", en: 'I have a brother' },
            { id: 'jai-une-soeur', fr: "J'ai une sœur", en: 'I have a sister' },
            { id: 'voici-ma-mere', fr: 'Voici ma mère', en: 'This is my mother' },
            { id: 'voici-mon-pere', fr: 'Voici mon père', en: 'This is my father' },
            { id: 'je-nai-pas-denfants', fr: "Je n'ai pas d'enfants", en: 'I have no children' },
          ],
          roleplay: {
            scene: 'A new friend is looking at a photo of your family and asks who everyone is.',
            goals: ['Point out two people in the photo', 'Say whether you have brothers or sisters', 'Ask about their family with "Et vous ?"'],
          },
        },
        {
          title: 'He and she',
          goal: 'Give someone else\'s name and age, and your own age.',
          note: "## Age takes avoir\nFrench says you *have* years, not that you *are* them.\n- *J'ai trente ans.* I am thirty.\n- *Il a dix ans.* He is ten.\n- *Quel âge avez-vous ?* How old are you?\n\n**Il** is he, **elle** is she.",
          items: [
            { id: 'il-sappelle', fr: "Il s'appelle …", en: 'His name is … (any name)' },
            { id: 'elle-sappelle', fr: "Elle s'appelle …", en: 'Her name is … (any name)' },
            { id: 'il-a-dix-ans', fr: 'Il a dix ans', en: 'He is ten years old' },
            { id: 'quel-age-avez-vous', fr: 'Quel âge avez-vous ?', en: 'How old are you?' },
            { id: 'jai-trente-ans', fr: "J'ai trente ans", en: 'I am thirty years old' },
          ],
          roleplay: {
            scene: 'You are telling a colleague about a brother, sister or friend.',
            goals: ['Give the person\'s name', 'Give an age, theirs or yours', 'Ask your colleague a question back'],
          },
        },
        {
          title: 'Likes and dislikes',
          goal: 'Say what you like and do not like.',
          note: "## Aimer\n- *J'aime* I like\n- *J'adore* I love\n- *Je n'aime pas* I do not like\n\nFrench keeps *the* where English drops it: *J'aime **le** café*, I like coffee.",
          items: [
            { id: 'jaime-le-cafe', fr: "J'aime le café", en: 'I like coffee' },
            { id: 'je-naime-pas-le-the', fr: "Je n'aime pas le thé", en: 'I do not like tea' },
            { id: 'jadore-la-musique', fr: "J'adore la musique", en: 'I love music' },
            { id: 'quest-ce-que-vous-aimez', fr: "Qu'est-ce que vous aimez ?", en: 'What do you like?' },
            { id: 'moi-aussi', fr: 'Moi aussi', en: 'Me too' },
          ],
          roleplay: {
            scene: 'A host is deciding what to serve and wants to know your tastes.',
            goals: ['Say one thing you like', 'Say one thing you do not like', 'Agree with something they like'],
          },
        },
      ],
    },
    {
      title: 'En ville',
      about: 'Finding your way',
      lessons: [
        {
          title: 'Where is it?',
          goal: 'Ask where a place is and understand a simple answer.',
          note: "## Où est, où sont\n- **Où est** … ? for one thing: *Où est la gare ?*\n- **Où sont** … ? for several: *Où sont les toilettes ?*\n\n*Ici* is here, *là-bas* is over there.",
          items: [
            { id: 'ou-est-la-gare', fr: 'Où est la gare ?', en: 'Where is the station?' },
            { id: 'ou-sont-les-toilettes', fr: 'Où sont les toilettes ?', en: 'Where are the toilets?' },
            { id: 'cest-ici', fr: "C'est ici", en: 'It is here' },
            { id: 'cest-la-bas', fr: "C'est là-bas", en: 'It is over there' },
            { id: 'cest-loin', fr: "C'est loin ?", en: 'Is it far?' },
          ],
          roleplay: {
            scene: 'You have just arrived in a French town and stop a passer-by.',
            goals: ['Excuse yourself and ask where something is', 'Ask whether it is far', 'Thank them'],
          },
        },
        {
          title: 'Directions',
          goal: 'Follow and give simple directions.',
          note: '## Left, right, straight on\n- **à gauche** left\n- **à droite** right\n- **tout droit** straight on\n\n*Droite* (right) ends with a sounded **t**; *droit* (straight) does not. Listen for it.',
          items: [
            { id: 'a-gauche', fr: 'À gauche', en: 'To the left' },
            { id: 'a-droite', fr: 'À droite', en: 'To the right' },
            { id: 'tout-droit', fr: 'Tout droit', en: 'Straight on', tip: 'No final t sound, unlike "à droite".' },
            { id: 'pres-dici', fr: "Près d'ici", en: 'Near here' },
            { id: 'je-cherche-un-hotel', fr: 'Je cherche un hôtel', en: 'I am looking for a hotel' },
          ],
          roleplay: {
            scene: 'You are looking for somewhere to stay, and then a tourist asks you the way.',
            goals: ['Say what you are looking for', 'Repeat back the directions you are given', 'Give a direction of your own'],
          },
        },
        {
          title: 'Tickets',
          goal: 'Buy a ticket and ask when.',
          note: "## Pour and quand\n- *Un billet **pour** Paris*: a ticket **to** Paris.\n- *À quelle heure ?* At what time?\n- *Aujourd'hui* today, *demain* tomorrow.\n\n**Bonne journée** is said on leaving: *have a good day*.",
          items: [
            { id: 'un-billet-pour-paris', fr: "Un billet pour Paris, s'il vous plaît", en: 'A ticket to Paris, please' },
            { id: 'a-quelle-heure', fr: 'À quelle heure ?', en: 'At what time?' },
            { id: 'aujourdhui', fr: "Aujourd'hui", en: 'Today' },
            { id: 'demain', fr: 'Demain', en: 'Tomorrow' },
            { id: 'merci-bonne-journee', fr: 'Merci beaucoup, bonne journée', en: 'Thank you very much, have a good day' },
          ],
          roleplay: {
            scene: 'You are at the ticket window of a railway station.',
            goals: ['Ask for a ticket to a city', 'Say whether it is for today or tomorrow, and ask the time', 'Thank the clerk and wish them a good day'],
          },
        },
      ],
    },
    {
      title: 'Le temps',
      about: 'Times and plans',
      lessons: [
        {
          title: 'Telling the time',
          goal: 'Ask and tell the time on the hour.',
          note: "## Il est …\n- *Quelle heure est-il ?* What time is it?\n- *Il est trois heures.* It is three o'clock.\n- *Il est midi.* It is noon. *Il est minuit.* It is midnight.\n\n*Heure* has a silent **h**, and the word before runs into it: *trois‿heures*.",
          items: [
            { id: 'quelle-heure-est-il', fr: 'Quelle heure est-il ?', en: 'What time is it?' },
            { id: 'il-est-trois-heures', fr: 'Il est trois heures', en: "It is three o'clock" },
            { id: 'il-est-midi', fr: 'Il est midi', en: 'It is noon' },
            { id: 'le-matin', fr: 'Le matin', en: 'In the morning' },
            { id: 'le-soir', fr: 'Le soir', en: 'In the evening' },
          ],
          roleplay: {
            scene: 'Your phone is dead and you ask someone at the bus stop.',
            goals: ['Ask the time', 'Tell the time when they ask you later (pick an hour)', 'Say whether you prefer the morning or the evening'],
          },
        },
        {
          title: 'Days of the week',
          goal: 'Name the days and say what day it is.',
          note: '## The week\nlundi, mardi, mercredi, jeudi, vendredi, samedi, dimanche\n\nDays have no capital letter in French, and the week starts on **lundi**. *Nous sommes lundi* is word for word *we are Monday*.',
          items: [
            { id: 'lundi-mardi-mercredi', fr: 'Lundi, mardi, mercredi', en: 'Monday, Tuesday, Wednesday' },
            { id: 'jeudi-vendredi', fr: 'Jeudi, vendredi', en: 'Thursday, Friday' },
            { id: 'samedi-dimanche', fr: 'Samedi, dimanche', en: 'Saturday, Sunday' },
            { id: 'quel-jour-sommes-nous', fr: 'Quel jour sommes-nous ?', en: 'What day is it?' },
            { id: 'nous-sommes-lundi', fr: 'Nous sommes lundi', en: 'It is Monday' },
          ],
          roleplay: {
            scene: 'You have lost track of the days on holiday and ask the hotel receptionist.',
            goals: ['Ask what day it is', 'Say the days of the week in order', 'Say what day it is today, for real'],
          },
        },
        {
          title: 'Making plans',
          goal: 'Agree a time to meet.',
          note: "## On\n**On** means *we* in everyday speech: *On se voit ce soir ?* Shall we see each other tonight?\n\n- *D'accord* is OK, agreed.\n- *À demain* is see you tomorrow; *à* plus any time works the same way: *à lundi*, *à ce soir*.",
          items: [
            { id: 'je-travaille-demain', fr: 'Je travaille demain', en: 'I am working tomorrow' },
            { id: 'je-suis-libre-samedi', fr: 'Je suis libre samedi', en: 'I am free on Saturday' },
            { id: 'on-se-voit-ce-soir', fr: 'On se voit ce soir ?', en: 'Shall we meet tonight?' },
            { id: 'daccord', fr: "D'accord", en: 'OK / Agreed' },
            { id: 'a-demain', fr: 'À demain', en: 'See you tomorrow' },
          ],
          roleplay: {
            scene: 'A friend calls to arrange a coffee this week.',
            goals: ['Say when you are busy', 'Say when you are free', 'Agree and say when you will see them'],
          },
        },
      ],
    },
  ],
};
