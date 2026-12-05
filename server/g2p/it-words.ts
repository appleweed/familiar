// Italian: what the spelling does not show.
//
// A stressed e or o is open unless its ending is listed in CLOSED_RHYMES; stress falls on
// the syllable before last unless the ending is listed in EARLY_ENDINGS. Words that break
// those patterns are in WORDS, written as a dictionary marks them: an accent on the
// stressed vowel, grave (è ò) for the open sounds and acute (é ó) for the closed ones.
// WORDS also holds a few words often typed without their accent.

const list = (s: string) => s.split(/\s+/).filter(Boolean);

/** From the stressed vowel to the end of the word. */
export const CLOSED_RHYMES = new Set(
  list(`
one ore oni ento ete etto ori etta oso ezza ese e eso essa esa ette o ona esi ondo evano ettere evole eno edi orso
egno onto onda onte esco onta onti egni essero etevi ome edo egli edere oce ogna ebbero ondi ersi onde esca eggio
engono essimo edono ecca egna orsi orse ogni ontro esci engo orsa esce onnie es ow ogno entro orni ece omma orma
ondere omba ecchi olvere oci oste eme endio ecchie olle eghi endono oy escono ory ettero ent ettimi etelo ox edie
ondono
`),
);

/** Final letters of words stressed on the third syllable from the end. */
export const EARLY_ENDINGS = new Set(
  list(`
ica ico ono bile imo dere oli ole vano tere simo tevi tico tica ssimo abile ttere imi ibile gere temi iche dono
atevi vere colo ndere tano sero coli vole telo atemi evano nica ssero evole dici avano moci amoci bili nico cono
bero gono rica ngere ime dermi rono atico fica dine derlo sano gine etevi ndono gico tici dano ifica cola timo ivere
idere bbero ngono icolo timi fico rico mere tono dersi scono tiche sima ssima ntano vono tami ggere stica lici atica
gini ssano edono tolo atelo ibili gica icoli bito stico ttimo tola amera lico mine scere toli golo overe mene dimi
ifico metri lano vola edici sico lica ttero stere ntico simi ciano obile onica ttimi ogico etica teci ateci
`),
);

const WORDS = `
più così perché già giù può però cioè città sarà
nón pér sóno hò cón nò quésto dél sólo délla èssere sò óra óh quésta pèrche quéllo mólto vóglio allóra éhi còsi
davvéro ancóra dóve véro nói délle quélla stò quél nélla crèdo vói dópo gìa amìco pósto sémbra giórno vedére signór
aspètta avére avéva sénti appéna sapére quésti avévo quéste signóra pùo insième stésso sótto éh sàra èrano buòna
móglie succéde polizìa méntre lètto paùra uòmini néi màcchina quélle ciò séra diàvolo piacére cólpa dovrésti sóla
crèdi dòllari ùltima sapévo nélle mésso cuòre spéro quélli dovrémmo ascólta diffìcile nùmero qualsìasi gènere mèsi
conósco sópra avévi càvolo capitàno sìano perfètto ménte avrésti céna fàcile vógliono mólti pistòla rè ciòe vóglia
cìtta sméttila bére óttimo paròle immàgino óddio amìca éntra scélta mólte tórna véde stùpido déllo conósci gióvane
lontàno cérca capélli sòlito véra óltre sémplice aspètto bócca permésso scùsami dévono potére férmo mèse chièdere
tórno detèctive pèro métti strónzo segréto cólpo vénga sapéva tenére vìttima cèntro néllo sóle légge spésso làsciami
rispètto rispósta sarésti pèggio addìo pièno compagnìa propòsito attènto sémbri stéssi conósce iì dàvid vàttene
intórno vìdeo èsserci dólce aèreo péter sètte sénte quàlcun néro zòna lìnea sìmile ricérca péna stésse altriménti
dicéva lèttera sénta scélto compùter stùpida avrémmo fréddo promésso esèrcito ascóltami ànima férma siéditi férmati
chièsa sapévi férmi vìsita sàrah éhm tàvolo rótto contènto conóscere vólo còdice migliór lìbera témo cérco documénti
giùdice móstro buòne órdini vedèrlo trèno óttima àbbiano fàrcela perìodo energìa càlmati pósti rósso tócca vìncere
nascósto schérzo testimòne potésse ottenére potéssi pianéta inóltre divèrsi gesù ritórno enórme progètto suppóngo
mólta córrere fréga cóllo maggiór scégliere méta perfètta protéggere còllege ascólti sémbrano spìrito guàrdami
lóndra nemìco felìci gióvani cérchi sentiménti inùtile ùtile chiàmano andàrtene cómpito strónza córte pénsano ìsola
pòvero òpera buòni vérde sarémmo contìnui àlzati marìa fìdati svéglia magìa effètto smésso prìncipe féde nipóte
débole siì chièderti bùio malattìa rispósto muòviti sìndaco parécchio vènto moménti sbrìgati cadére pèrdita èccoci
potèvi teorìa chiàmami dovére dovréste chiéde àrea prènderti créderci stélle ié èsserlo cènto preóccupi àngelo
pòpolo cìnema stélla lèttere nùmeri mèrito vedèrmi léggi sàbato póllo rótta éntri mèzza dóccia orológio andàrsene
spósa làscialo pàgina móstra testimòni néra muòre bigliétti dìmmelo talènto amìche séria dóppio conóscerti svéglio
règola òspiti doménica éta apprézzo chilómetri guàrdati andàrcene créscere pòvera sospètto tràppola róssa commésso
óssa róma finóra màcchine presènto móstri percènto cólpi assième dicévo dirètto terapìa ténga sedére véri góla
dìrmelo dìrglielo svégliati schérzi perdóno òspite crédito stòmaco anàlisi muóversi mèrita attórno smétterla màncano
divàno sociéta scrivanìa tólto desìderi èccoti cìa prèstito proièttile méttiti fòlle propósta tuttavìa sìmili
prènderla bugìe léo ascólto facciàmolo débito còmodo dirètta agenzìa vólto intervènto giurìa ómbra smétti néri
lìmite bugìa méttermi evènto vénne dóno pètto stréga còso ódia métterti chlóe sónno malapéna conóscerla lìberi
tògliere vóti compliménti època mèriti volére antìcipo stùpidi preóccupa àlberi andiàmocene béstia colóro càspita
óccupo pènsaci ìncubo fattorìa corridóio muóverti làsciala ripòso tecnologìa véndita tògliti càrcere vóto follìa
méssi divèrtiti rómpere episóde sémbro èssermi prète èlena cómpiti cèrcano uccìderti ripéto figùrati méssico sincéro
rètta véda rebècca tróvano diffìcili èccomi oggètto segréta ricévere zùcchero crìmini scémo dispósto prèndero
perdónami propriéta dódici nàscita incóntri àngela ocèano chièderle èsserne desìdera strónzi spiéga stìano métterci
avréste convìncere dólci àbiti pòveri aspéttano fégato tórre cóle frédda dróghe siéda ricòrdati splèndida zómbie
prodótto prèndilo succéda prèside bécco èsseri róssi vétro cadàveri pénna prènditi àlibi óffro smettétela hoùse códa
pistòle corrètto chiéda sistèmi méttono splèndido tedéschi vére accètto démone sciocchézze pericolósa eroìna nervósa
conférma orécchio méttilo raccògliere mòrso lìmiti fóttiti unifórme tràmite sóphie vìsite argènto incantésimo
collòquio dicévi tappéto accadére córto lavórano óffre muóve appassiòna pèssimo àmano dìglielo èssersi mìnima
métterlo orgóglio scélte mósca veìcolo proièttili vérgine conóscono àuguro nascósta fòste ségui éli fàrmaci egoìsta
bàrbara óccupa richiéde ipòtesi bómbe méttersi poesìa depòsito funziònano pèsca muòri ménti tócco flòrida conósca
pàrlami cóma fatìca immàgina diméntica andàtevene caténa fémmina bàttito lóu rivedère ossìgeno affètto léslie
uccìderla pàgano signìfichi démoni óccupi dòllaro tiénilo cortesìa strategìa sìmbolo fantasìa natalìe débiti sìntomi
riavère brìndisi ammétterlo segreterìa batterìa pòrtalo tèrmini desìdero fotografìa èsserti pazzìa antìca dàmmelo
àngeli còmplice protéggerti mètodo ùnici métterla benedìca telèfoni stùpide cocaìna contìnuano temére àbita méttila
emorragìa malattìe capàcita lìnee autopsìa bàmbola éntrano diméntichi càmbiano védova prènderci interrómpere spìriti
accòmodi economìa prèndila cùcciolo abìlita spégnere èstero rosìe guàrdalo crònaca véngano fàscino antìco pàssami
portàtile òrgani cèllule mòdulo recùpero cardìaco fàcili sòlita pàssera làurea màngiano felìcita gallerìa scàndalo
prìncipi pìllola prènderli pulizìe àcido inùtili sìndrome perméttermi cànada pòrtala càlibro césare fagiòli mètodi
òpere tiéniti sìngola biancherìa òdiano lìquido fotografìe chirurgìa àgito chièdero vòmito inìziano sedèrmi prèndera
mònaco parliàmone perìmetro menù rècita preóccupo ìncubi tòrnano proibìto ùtili satèllite pròvaci adòrano tógliermi
insòlito làmpada lavanderìa véndite sedérsi diàgnosi muóverci sàtana uccìderci conóscerlo nàusea infermerìa fàrmaco
cómpiere andàrvene pàolo sofìa scòrdatelo vàlido mòstrano mìssili conóscervi créscita ìndicano fenòmeno òbbligo
artìe circùito sàppiano òrbita fòrmula órdino finìscila chièdergli pèrdite prènderne lotterìa consìdera gìrano
còmoda manìaco dàmmela brìvidi fotògrafo vógliano eccètera mèritano tiénila protéggerla estrànei étero sciòpero
vàlida gòditi prènderle protéggermi garanzìa chièdervi tóglierti legìttima milàno léggerlo fràgile mòstrami epidemìa
fècero compòrtati discùterne compagnìe valerìe ràpido dibàttito categorìa filosofìa estràneo democrazìa guàrdala
paùre rènderti permétterci radìci consìderi aèrea cénere pèrderti mìssile abitùdini tècnici céneri pòllice tìmido
giòcano chièderglielo mutandìne ammèttilo gelosìa àquila teorìe poesìe pècore convìncerlo ùmile véscovo farmacìa
nascónderti màurice enrìco paranòico confratèrnita psicòlogo chièdertelo ràpida tènero sophìa perméttersi batterìe
pàllida nùcleo chiàmalo àrabo pulizìa bàciami ironìa fòrbici uccìderli fàmmelo benèssere tèssera protéggerlo
ferrovìa uccìdilo spàrano chièdermelo lìvidi muóvermi làsciaci facciàmola prèndertela librerìa necéssita convìncermi
scommétterci anònima aràchidi ànatra vénnero métterli cugìni energìe consìdero richiàmami chilómetro ipòcrita
fantasìe ìntima órdina tènebre càpsula psicologìa antìdoto mòduli fàrmelo trascòrrere àree sòlite frigorìfero vìgili
autògrafo veìcoli dìrvelo temporànea anomalìa méntore portàtela signorìa méttera erèdita periferìa pècora àsino
màndami brusìo temporàneo susìe làsciali avèrmelo èccone metàfora permétterti cèllula èsserle lìbere sòliti rènee
èccovi pòrtaci lasciàtela àlito prevedère cavallerìa cògliere sòlido convìncerla lùcido abbandòno profezìa dàtegli
cùpola distìnguere georgìe èvita godére signìficano gómito lucìa àprila sùpera àprilo còmodi prèndili biologìa
èsservi sìgaro àrbitro tìralo arrìvino chièdigli baùle elicòtteri gentiluòmini fùnebre prèndervi centìmetro
nostalgìa fràncine ùtero sotterràneo próvoca rèndera aiùtaci corsìa pàllido òrgano cìmice olimpìadi antidolorìfici
bìbita créderti possedère loùie vènere dìrcelo unìsciti spontànea gràvita chièdilo pèrdero armonìa nicóla giàcomo
ingegnerìa tìmida suònano dìtegli rìgido tógliersi ripèterlo invìo attàccano métterle protéggerci resìdui intùito
conóscermi rènderla regìme spiégami costrìngermi pèrderla chiàmala arrènderti indivìdui formìche scìa bùssola
agenzìe artiglierìa pùgile antìche invàno fàtela prèstiti débbano catàstrofe infórmati proteìne vìscido diàlogo
telefònici suòcera suvvìa tribù conóscerci rècluta vènderla ricòrdami bìsturi èsito gènero sànguina tòssici scòrrere
òrfani éccita mòrbido rubrìca ìndice protòtipo stàrtene schèletro sìgari còfano inségnano caffetterìa méttervi
tròvino penèlope ecografìa convìncerti regìa mettiàmola nòmina càmice fiammìferi nascónderci méttili distrùggerlo
fìsici diàmogli stèreo portiàmolo avèrcela òdino vìgile pòlizza èsteri iiì còllera cómprano chìmici incóntrano
gàmberi vitamìne consìderalo colpìscilo sòlida sìntomo brìvido satèlliti cìmici fàrglielo arrénditi intére cavàrsela
scrìverlo chiamèra equìvoco potèrcela spégnilo preóccupano màgici gratùito divìderci guàrdali lucìfero crèano
allelùia lìquidi fàrtela amnesìa fàteli riméttiti portàteli bìbite
`;

/** Unmarked spelling to marked spelling. */
export const MARKED = new Map<string, string>(list(WORDS).map((w) => [w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), w]));
