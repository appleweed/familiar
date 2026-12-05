// French: the words and word classes the reading rules in fr.ts cannot work out.

const list = (s: string) => s.split(/\s+/).filter(Boolean);

/**
 * Whole words in phonetic spelling, without stress. "+z", "+t" or "+n" after one is the
 * sound its silent last letter gives back before a vowel (liaison).
 */
const LISTED = `
le=lə la=la les=le+z un=œ̃+n une=yn des=de+z du=dy de=də au=o aux=o+z ce=sə cet=sɛt cette=sɛt ces=se+z
mon=mɔ̃+n ton=tɔ̃+n son=sɔ̃+n ma=ma ta=ta sa=sa mes=me+z tes=te+z ses=se+z notre=nɔtʁ votre=vɔtʁ nos=no+z vos=vo+z
leur=lœʁ leurs=lœʁ+z je=ʒə tu=ty il=il elle=ɛl on=ɔ̃+n nous=nu+z vous=vu+z ils=il+z elles=ɛl+z me=mə te=tə se=sə
ne=nə que=kə qui=ki et=e est=ɛ+t es=ɛ a=a as=a ai=e ont=ɔ̃+t sont=sɔ̃+t suis=syi+z êtes=ɛt en=ɑ̃+n dans=dɑ̃+z
chez=ʃe+z sans=sɑ̃+z sous=su+z sur=syʁ par=paʁ pour=puʁ avec=avɛk mais=mɛ ou=u où=u si=si y=i ni=ni car=kaʁ
donc=dɔ̃k plus=ply+z très=tʁɛ+z pas=pa tout=tu+t tous=tus toute=tut toutes=tut bien=bjɛ̃+n rien=ʁjɛ̃+n bon=bɔ̃+n
quand=kɑ̃+t grand=ɡʁɑ̃+t petit=pəti+t gros=ɡʁo+z deux=dø+z trois=tʁwa+z six=sis+z dix=dis+z huit=yit sept=sɛt cinq=sɛ̃k
neuf=nœf vingt=vɛ̃+t cent=sɑ̃+t mille=mil quatre=katʁ onze=ɔ̃z soixante=swasɑ̃t
femme=fam femmes=fam monsieur=məsjø messieurs=mesjø madame=madam mesdames=medam mademoiselle=madmwazɛl
fils=fis ville=vil pays=pɛi paysage=pɛizaʒ paysan=pɛizɑ̃ eu=y eus=y eut=y eue=y août=ut oignon=ɔnjɔ̃
second=səɡɔ̃+t seconde=səɡɔ̃d examen=ɛɡzamɛ̃ faisons=fəzɔ̃ faisait=fəzɛ faisais=fəzɛ faisant=fəzɑ̃ faisaient=fəzɛ
automne=otɔn hier=jɛʁ pied=pje+t pieds=pje nez=ne clef=kle œil=œj yeux=jø œuf=œf œufs=ø bœuf=bœf bœufs=bø
chœur=kœʁ écho=eko orchestre=ɔʁkɛstʁ technique=tɛknik psychologie=psikoloʒi chaos=kao gentil=ʒɑ̃ti outil=uti
fusil=fyzi sourcil=suʁsi persil=pɛʁsi nombril=nɔ̃bʁi tabac=taba estomac=ɛstoma porc=pɔʁ nerf=nɛʁ cerf=sɛʁ
plomb=plɔ̃ poêle=pwal solennel=solanɛl ennemi=ɛnmi ennui=ɑ̃nyi emmener=ɑ̃mne wagon=vaɡɔ̃ parfum=paʁfœ̃
dessus=dəsy dessous=dəsu quelque=kɛlkə quelques=kɛlkə+z aujourd'hui=oʒuʁdyi peut-être=pøtɛtʁ est-ce=ɛs
qu'est-ce=kɛs parce=paʁs week-end=wikɛnd bientôt=bjɛ̃to os=ɔs ok=oke okay=oke eh=ɛ oh=ɔ hé=e longtemps=lɔ̃tɑ̃ mme=madam mlle=madmwazɛl mr=məsjø dr=dɔktœʁ vrai=vʁɛ peuvent=pœv gars=ɡa presque=pʁɛskə lorsque=lɔʁskə puisque=pyiskə alcool=alkɔl cool=kul yacht=jɔt
dix-sept=disɛt dix-huit=dizyit dix-neuf=diznœf quatre-vingt=katʁəvɛ̃ quatre-vingts=katʁəvɛ̃ vingt-deux=vɛ̃tdø
vingt-trois=vɛ̃ttʁwa vingt-quatre=vɛ̃tkatʁ vingt-cinq=vɛ̃tsɛ̃k vingt-six=vɛ̃tsis vingt-sept=vɛ̃tsɛt vingt-huit=vɛ̃tyit vingt-neuf=vɛ̃tnœf
asseoir=aswaʁ étions=etjɔ̃ aiguille=eɡyij album=albɔm rhum=ʁɔm sud=syd riz=ʁi cul=ky clé=kle
`;

export interface Listed {
  ph: string;
  liaison: string;
}

export const WORDS = new Map<string, Listed>(
  list(LISTED).map((entry) => {
    const [w, rest] = entry.split('=');
    const [ph, liaison = ''] = rest.split('+');
    return [w, { ph, liaison }];
  }),
);

/** Small words that lean on their neighbours and carry no stress. */
export const UNSTRESSED = new Set(
  list(`
le la les un une des du de au aux ce cet cette ces mon ton son ma ta sa mes tes ses notre votre nos vos leur
je tu il elle on nous vous ils me te se ne que qui et est es a ai en dans sur par pour mais ou
si y ni car plus pas comme dont à dès très sans sous chez quel quelle quels quelles leurs elles
`),
);

/** Linking words that get a light stress only. */
export const LIGHT = new Set(list('alors comment avec quoi'));

/** Words whose silent last letter is sounded before a vowel. */
export const LIAISON = new Set(
  list(`
les des ces mes tes ses nos vos leurs aux un mon ton son on nous vous ils elles en dans chez sans sous très plus
tout est sont ont petit grand gros bon deux trois vingt cent quand bien rien quelques plusieurs autres certains
grands petits bons beaux nouveaux vieux mauvais six dix
`),
);

/** Words starting with an h that blocks liaison ("les héros"). */
export const ASPIRATED_H =
  /^h(?:éros|aricot|aut|asard|onte|uit|ache|aie|aine|alte|amster|anche|andicap|arpe|érisson|ibou|ockey|ollande|omard|ongr|ors|ousse|url|utte|all|amburger|areng|arcel|âte|ausse|eurt|iérarch|och|ublot|uer)/;

/** Words in -ent that are not plural verbs: the ending is the nasal vowel. Words in -ment need no listing. */
export const ENT_SPOKEN = new Set(
  list(`
argent agent accent accident client content continent couvent différent évident excellent fréquent incident
innocent intelligent parent patient permanent précédent présent président prudent récent résident sergent souvent
talent urgent violent absent ardent décent équivalent orient serpent torrent transparent apparent adolescent
concurrent conscient impatient inconvénient ingrédient récipient compétent éminent imminent indifférent insolent
négligent occident diligent détergent
`),
);

/** Plural verbs that happen to end in -ment. */
export const MENT_VERBS = new Set(list('aiment dorment forment ferment fument calment nomment estiment expriment affirment confirment allument'));

/** Words in -er where the r is sounded. */
export const ER_SPOKEN = new Set(
  list('hier fier hiver amer enfer cancer super laser poker hamster cuiller revolver leader joker reporter starter cutter charter traver enver univer diver perver rever'),
);

/** Words whose last consonant is sounded although the rules would drop it. */
export const FINAL_SPOKEN = new Set(
  list(`
bus sens ours mars hélas jadis tennis cactus virus bonus campus terminus minus lotus sinus consensus processus
versus bis gratis oasis iris maïs vis lys atlas couscous cassis
net brut but ouest test zut chut mat internet basket foot set kit scout flirt short spot dot concept script abrupt
bled raid stand stop slip clip ketchup handicap bip hop flop pop gag grog blog zigzag gang zinc
`),
);
