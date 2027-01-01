/**
 * WaterLite — What each button does, shown when the pointer rests on it.
 * One list for the whole app: a button is found by its id or by one of the data attributes below.
 * A button with a title of its own keeps it.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Tips = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const ATTRS = ['data-act', 'data-tab', 'data-menu', 'data-settool', 'data-ptab', 'data-ish', 'data-msh', 'data-pipecol', 'data-cdel', 'data-fit', 'data-addprv', 'data-addvfd', 'data-load', 'data-loaddel', 'data-designtk', 'data-captk', 'data-open', 'data-cat', 'data-vp-act', 'data-vp-del', 'data-vp-dl', 'data-aci', 'data-csidx', 'data-klexp'];

  // id, or attribute=value, or attribute alone: [Hindi, English]
  const TIPS = {
    // Menus
    'data-menu=file': ['प्रोजेक्ट खोलना, सहेजना, नक्शा भरना और निकालना', 'Open, save, import and export'],
    'data-menu=edit': ['बदलाव वापस लेना और नेटवर्क सुधारना', 'Undo changes and repair the network'],
    'data-menu=view': ['नक्शे पर क्या दिखे', 'What the map shows'],
    'data-menu=draw': ['नक्शे पर सड़क, वार्ड, टंकी वगैरह बनाना', 'Draw roads, wards, tanks and more'],
    'data-menu=design': ['आबादी से टंकी तक, डिज़ाइन के चरण', 'The steps of the design, from people to tanks'],
    'data-menu=outputs': ['DPR, नक्शे और L-Section निकालना', 'DPR, drawings and L-Sections'],
    'data-menu=help': ['मदद, नियम, भाषा और नया version', 'Help, code rules, language and updates'],
    'data-act=home': ['शुरू की स्क्रीन पर जाएँ', 'Go to the start screen'],
    'data-act=newProj': ['नया खाली प्रोजेक्ट शुरू करें', 'Start a new, empty project'],
    'data-act=saveProj': ['प्रोजेक्ट सहेजें (Ctrl+S)', 'Save the project (Ctrl+S)'],
    'data-act=importDxf': ['PDF या DXF नक्शे से पाइप और जंक्शन पढ़ें', 'Read pipes and junctions from a PDF or DXF drawing'],
    'data-act=importInp': ['EPANET की .inp file से नेटवर्क खोलें', 'Open a network from an EPANET .inp file'],
    'data-act=importKml': ['Google Earth की KML / KMZ file नक्शे पर लाएँ', 'Bring a Google Earth KML / KMZ file onto the map'],
    'data-act=openPattern': ['दिन के हर घंटे की मांग औसत की कितनी गुना है, यह तालिका में भरें', 'Fill in how many times the average each hour of the day draws'],
    'data-act=oldNetwork': ['पुराना नक्शा या फ़ाइल लाकर देखें कि कहाँ कौन-सा पाइप था और अब कितना व्यास चाहिए', 'Bring in an old map or file and see which pipe lay where and which diameter is needed now'],
    'data-act=compareTable': ['Excel या CSV की पाइप तालिका से नेटवर्क मिलाएँ', 'Compare the network with a pipe table in Excel or CSV'],
    'data-act=openMatLib': ['पाइप की सामग्री और साइज़ देखें', 'See pipe materials and sizes'],
    'data-act=exportDxf': ['डिज़ाइन का नक्शा DXF में निकालें', 'Save the design plan as DXF'],
    'data-act=exportKml': ['Google Earth में देखने की file बनाएँ', 'Make a file for Google Earth'],
    'data-act=exportInp': ['EPANET में खोलने की .inp file बनाएँ', 'Make an .inp file for EPANET'],
    'data-act=exportWtg': ['WaterGEMS का मॉडल (.wtg) बनाएँ, पंप, वाल्व और 24 घंटे के साथ, और दोनों के नतीजे मिलाएँ। इस PC पर WaterGEMS होना चाहिए', 'Make a WaterGEMS model (.wtg), with pumps, valves and the 24 hours, and compare the results of both. WaterGEMS has to be on this PC'],
    'data-act=exportDpr': ['मात्रा और लागत की Excel बनाएँ', 'Make the Excel file of quantities and cost'],
    'data-act=undo': ['पिछला बदलाव वापस लें (Ctrl+Z)', 'Undo the last change (Ctrl+Z)'],
    'data-act=redo': ['वापस लिया बदलाव फिर से करें (Ctrl+Y)', 'Do the undone change again (Ctrl+Y)'],
    'data-act=autoJoin': ['पास-पास के कटे सिरे अपने-आप जोड़ें', 'Join loose ends that lie close together'],
    'data-act=autoRepair': ['नेटवर्क की कमियाँ ढूँढें और जो हो सके सुधारें', 'Find faults in the network and mend what can be mended'],
    'data-act=renumber': ['जंक्शन और पाइप को नए सिरे से नंबर दें', 'Number the junctions and pipes afresh'],
    'data-act=viewLayout': ['सिर्फ़ पाइप और जंक्शन दिखाएँ', 'Show the bare pipes and junctions'],
    'data-act=viewZones': ['टंकियों के ज़ोन रंग से दिखाएँ', 'Show the zones of the tanks in colour'],
    'data-act=viewDesign': ['व्यास, दबाव और वेग दिखाएँ', 'Show sizes, pressures and velocities'],
    'data-act=fitView': ['पूरा नेटवर्क स्क्रीन में लाएँ', 'Fit the whole network on the screen'],
    'data-act=toggleDrawer': ['नीचे की तालिकाएँ खोलें या बंद करें', 'Open or close the tables below'],
    'data-act=openGeoref': ['नक्शे को धरती पर उसकी सही जगह बैठाएँ', 'Put the drawing at its true place on the earth'],
    'data-act=openOffline': ['इलाके का नक्शा रखें, ताकि इंटरनेट के बिना दिखे', 'Keep the map of an area for use without internet'],
    'data-act=toolRoad': ['सड़क खींचें; दो समानांतर किनारे बनेंगे', 'Draw a road; it shows as two parallel edges'],
    'data-act=toolSpot': ['ज़मीन की ऊँचाई (GL) का बिंदु लगाएँ', 'Place a ground level point'],
    'data-act=toolWard': ['वार्ड का घेरा बनाएँ', 'Draw the outline of a ward'],
    'data-act=toolSource': ['टंकी या स्रोत लगाएँ (सीवर में STP / निकास)', 'Place a tank or source (STP / outfall for sewers)'],
    'data-act=toolBarrier': ['रेल, नदी जैसी रेखा खींचें जिसे ज़ोन पार न करे', 'Draw a line, such as a railway or river, that zones do not cross'],
    'data-act=toolCrossing': ['बैरियर पर वह जगह बताएँ जहाँ से पाइप जा सके', 'Mark where pipes may pass a barrier'],
    'data-act=toolZonePoly': ['घेरा बनाकर तय करें कि कौन-सा इलाका एक ज़ोन हो', 'Draw round an area that is to be one zone'],
    'data-act=toolLasso': ['घेरा बनाकर कई चीज़ें एक साथ चुनें या मिटाएँ', 'Draw round several things to pick or delete them together'],
    'data-act=goTab_population': ['वार्ड, जनगणना और पानी की मांग', 'Wards, census and water demand'],
    'data-act=goTab_zoning': ['शहर को टंकियों के ज़ोन में बाँटें', 'Divide the town into tank zones'],
    'data-act=solveNow': ['मौजूदा व्यास से दबाव और वेग निकालें; व्यास नहीं बदलते', 'Work out pressures and velocities with the present sizes; sizes stay'],
    'data-act=goTab_design': ['पाइपों के व्यास तय करें', 'Choose the pipe sizes'],
    'data-act=goTab_simulation': ['दिन भर पानी का चलना और टंकियों का जलस्तर देखें', 'See the flow and the tank levels through the day'],
    'data-act=goTab_tank': ['टंकी की संरचना और सरिये का डिज़ाइन', 'Structure and steel of the tank'],
    'data-act=goTab_outputs': ['लागत, DPR और सारी files', 'Cost, DPR and all files'],
    'data-act=openLsec': ['पाइप का लंबा काट (ज़मीन, पाइप, दबाव) देखें', 'See the long section of a pipe line'],
    'data-act=openHelp': ['App कैसे चलाएँ', 'How to use the app'],
    'data-act=openCpheeo': ['डिज़ाइन के नियम और सीमाएँ', 'Design rules and limits'],
    'data-act=openTour': ['App का परिचय, एक-एक कदम', 'A tour of the app, step by step'],
    'data-act=toggleLang': ['हिन्दी / English बदलें', 'Switch between Hindi and English'],
    'data-act=openVisionPack': ['स्कैन वाले नक्शे पढ़ने का अलग pack', 'Optional pack for reading scanned drawings'],
    'data-act=openUpdate': ['नया version है या नहीं, देखें', 'See whether there is a new version'],
    // Top bar and map
    modWaterBtn: ['पेयजल का काम', 'Water supply'], modSewerBtn: ['सीवर का काम', 'Sewerage'],
    modeSimpleBtn: ['सिर्फ़ ज़रूरी सेटिंग दिखाएँ', 'Show only the main settings'], modeAdvBtn: ['सारी सेटिंग दिखाएँ', 'Show every setting'],
    btnHelpTop: ['App कैसे चलाएँ', 'How to use the app'], btnCpheeoTop: ['डिज़ाइन के नियम और सीमाएँ', 'Design rules and limits'],
    btnTourTop: ['App का परिचय, एक-एक कदम', 'A tour of the app, step by step'], btnLangTop: ['हिन्दी / English बदलें', 'Switch between Hindi and English'],
    viewLayoutBtn: ['सिर्फ़ पाइप और जंक्शन दिखाएँ', 'Show the bare pipes and junctions'], viewZonesBtn: ['टंकियों के ज़ोन रंग से दिखाएँ', 'Show the zones of the tanks in colour'], viewDesignBtn: ['व्यास, दबाव और वेग दिखाएँ', 'Show sizes, pressures and velocities'],
    hudOfflineBtn: ['इलाके का नक्शा रखें, ताकि इंटरनेट के बिना दिखे', 'Keep the map of an area for use without internet'],
    hudZoomIn: ['नक्शा बड़ा करें', 'Zoom in'], hudZoomOut: ['नक्शा छोटा करें', 'Zoom out'], hudFitBtn: ['पूरा नेटवर्क स्क्रीन में लाएँ', 'Fit the whole network on the screen'],
    gaApplyBtn: ['नक्शे को इसी जगह पक्का करें', 'Fix the drawing in this place'],
    drawerToggleBtn: ['नीचे की तालिकाएँ खोलें या बंद करें', 'Open or close the tables below'],
    drTabNodes: ['जंक्शन और टंकियों की तालिका', 'Table of junctions and tanks'], drTabLinks: ['पाइपों की तालिका', 'Table of pipes'], drTabAlerts: ['नेटवर्क की कमियाँ और चेतावनियाँ', 'Faults and warnings of the network'],
    drRerunBtn: ['तालिका में किए बदलावों से डिज़ाइन दोबारा चलाएँ', 'Run the design again with the changes made in the table'], drCsvBtn: ['यह तालिका CSV file में निकालें', 'Save this table as a CSV file'],
    wlModalClose: ['बंद करें', 'Close'],
    splashLangHi: ['App हिन्दी में', 'The app in Hindi'], splashLangEn: ['App English में', 'The app in English'],
    splashWaterBtn: ['पेयजल योजना शुरू करें', 'Start a water supply scheme'], splashSewerBtn: ['सीवर योजना शुरू करें', 'Start a sewerage scheme'], splashTankBtn: ['सिर्फ़ टंकी का डिज़ाइन करें', 'Design a tank only'],
    // Drawing reader
    dxfChooseFileBtn: ['PC से PDF या DXF नक्शा चुनें', 'Choose a PDF or DXF drawing'], dxfLoadUnderlayBtn: ['इस नक्शे को पीछे चित्र की तरह लगाएँ और ऊपर पाइप खुद खींचें', 'Lay this drawing behind the map and draw the pipes over it'],
    dxfLFit: ['पूरा नक्शा दिखाएँ', 'Show the whole drawing'], dxfPFit: ['पूरा नक्शा दिखाएँ', 'Show the whole drawing'],
    dxfPresetStdBtn: ['साफ़ बने नक्शे के लिए; पहले यही चलाएँ', 'For a cleanly made drawing; try this first'], dxfPresetRescueBtn: ['टूटी रेखाओं वाले नक्शे के लिए; दूर के सिरे भी जोड़ता है', 'For drawings with broken lines; joins ends that lie further apart'],
    dxfCancelBtn1: ['बिना कुछ लिए बंद करें', 'Close without taking anything'], dxfBuildBtn: ['चुनी layers से पाइप और जंक्शन बनाएँ', 'Make pipes and junctions from the chosen layers'],
    dxfScaleApplyBtn: ['लिखी लंबाई से नक्शे का स्केल तय करें', 'Set the scale from the length entered'], dxfScaleCancelBtn: ['स्केल न बदलें', 'Leave the scale as it is'],
    dxfSimilarDelBtn: ['इस जैसी सारी रेखाएँ हटाएँ', 'Remove all lines like this one'], dxfSimilarUndoBtn: ['हटाई रेखाएँ वापस लाएँ', 'Bring the removed lines back'], dxfSimilarCancelBtn: ['कुछ न हटाएँ', 'Remove nothing'],
    'data-ptab=qa': ['पढ़ने में मिली कमियाँ', 'What needs checking'], 'data-ptab=links': ['पढ़े गए पाइप', 'Pipes that were read'], 'data-ptab=points': ['पढ़े गए जंक्शन और टंकियाँ', 'Junctions and tanks that were read'],
    dxfBackBtn: ['Layers चुनने पर लौटें', 'Back to choosing layers'], dxfExportNodesBtn: ['जंक्शन की सूची निकालें', 'Save the list of junctions'], dxfExportNetBtn: ['पाइपों की सूची निकालें', 'Save the list of pipes'], dxfExportJsonBtn: ['पूरा पढ़ा हुआ नेटवर्क JSON में निकालें', 'Save the whole network as JSON'],
    dxfLoadBtn: ['यह नेटवर्क प्रोजेक्ट में लाएँ', 'Take this network into the project'],
    // Project
    t1SaveBtn: ['प्रोजेक्ट सहेजें (Ctrl+S)', 'Save the project (Ctrl+S)'], t1NewBtn: ['नया खाली प्रोजेक्ट; पहले बिना सहेजे काम के लिए पूछेगा', 'A new, empty project; asks first about unsaved work'],
    t1SampWater1: ['सीखने के लिए छोटा नमूना: एक टंकी से बँटता पानी', 'A small sample to learn with: one tank feeding a town'], t1SampWater2: ['नमूना: पंप, CWR और दो ज़ोन', 'Sample: pump, clear water reservoir and two zones'], t1SampSewer: ['सीवर का छोटा नमूना', 'A small sewer sample'],
    t1U4Btn: ['PDF या DXF नक्शे से पाइप, जंक्शन, लंबाई और GL पढ़ें', 'Read pipes, junctions, lengths and levels from a PDF or DXF drawing'],
    t1InpBtn: ['EPANET की .inp file से नेटवर्क खोलें', 'Open a network from an EPANET .inp file'], t1KmlInBtn: ['Google Earth की file से सड़कें, वार्ड या सीमा लाएँ', 'Bring roads, wards or outlines from a Google Earth file'], t1KmlOutBtn: ['नेटवर्क को Google Earth में देखने की file बनाएँ', 'Make a file to see the network in Google Earth'],
    t1ImportJsonBtn: ['पहले "File में रखें" से निकाली या किसी और से मिली प्रोजेक्ट file खोलें', 'Open a project file saved here before, or one that someone gave you'],
    'data-tab=project': ['प्रोजेक्ट का नाम, सहेजना और नक्शा भरना', 'Name, saving and import of the project'], 'data-tab=network': ['नक्शे पर पाइप, जंक्शन और टंकी बनाना या बदलना', 'Draw and change pipes, junctions and tanks'],
    'data-tab=population': ['वार्ड, जनगणना और मांग', 'Wards, census and demand'], 'data-tab=zoning': ['शहर को ज़ोन में बाँटना', 'Divide the town into zones'], 'data-tab=design': ['पाइपों के व्यास तय करना', 'Choose the pipe sizes'],
    'data-tab=simulation': ['दिन भर पानी का चलना और टंकियों का जलस्तर', 'Flow and tank levels through the day'], 'data-tab=tank': ['टंकी की संरचना और सरिया', 'Structure and steel of the tanks'], 'data-tab=outputs': ['लागत, DPR और सारी files', 'Cost, DPR and all files'],
    // Drawing tools
    'data-settool=select': ['चुनना और खिसकाना: किसी चीज़ पर click करें या उसे खींचें', 'Pick and move: click a thing or drag it'],
    'data-settool=road': ['सड़क: बिंदु लगाते जाएँ, Enter या double-click से पूरी करें। दो समानांतर किनारे बनेंगे; पाइप "लेआउट बनाएँ" से बिछेंगे', 'Road: click point by point, finish with Enter or a double click. It shows as two parallel edges; "Make Layout" lays the pipes'],
    'data-settool=junction': ['पाइपों का जोड़ (सीवर में मैनहोल) लगाएँ', 'Place a junction (a manhole for sewers)'],
    'data-settool=pipe': ['दो बिंदुओं के बीच पाइप: एक पर, फिर दूसरे पर click करें', 'A pipe between two nodes: click one, then the other'],
    'data-settool=source': ['टंकी या स्रोत लगाएँ (सीवर में STP / निकास)', 'Place a tank or source (STP / outfall for sewers)'],
    'data-settool=spot': ['ज़मीन की ऊँचाई (GL) का बिंदु; इनसे जंक्शन का GL निकलता है', 'A ground level point; the levels of junctions come from these'],
    'data-settool=ward': ['वार्ड का घेरा; आबादी, आबादी tab में भरें', 'Outline of a ward; enter its people in the Population tab'],
    'data-settool=boundary': ['परियोजना की सीमा, सिर्फ़ नक्शे पर दिखाने के लिए', 'Outline of the project, for show on the map only'],
    'data-settool=pump': ['पंप: पाइप के दोनों सिरों पर बहाव की दिशा में click करें; पाइप की लंबाई बनी रहती है', 'Pump: click both ends of a pipe in the direction of flow; the pipe keeps its length'],
    'data-settool=valve': ['दबाव घटाने वाला वाल्व (PRV): पाइप के दोनों सिरों पर बहाव की दिशा में click करें', 'Pressure reducing valve: click both ends of a pipe in the direction of flow'],
    'data-settool=barrier': ['रेल, नदी जैसी रेखा जिसे ज़ोन पार न करे', 'A line, such as a railway or river, that zones do not cross'],
    'data-settool=crossing': ['बैरियर पर वह जगह जहाँ से पाइप जा सके', 'The place where pipes may pass a barrier'],
    'data-settool=zonePoly': ['घेरे के अंदर का इलाका एक ज़ोन बनेगा', 'The area drawn round becomes one zone'],
    'data-settool=merge': ['दो जंक्शन को एक करें: पहले वह चुनें जो रहेगा', 'Make two junctions one: click first the one that stays'],
    'data-settool=split': ['पाइप को ठीक उसी जगह बाँटें जहाँ click करें', 'Cut a pipe at the very place you click'],
    'data-settool=lasso': ['घेरा बनाकर कई चीज़ें एक साथ चुनें या मिटाएँ', 'Draw round several things to pick or delete them together'],
    'data-settool=delete': ['जिस पर click करें वह मिट जाए; Ctrl+Z से वापस', 'Deletes what you click; Ctrl+Z brings it back'],
    // Network
    selElDel: ['चुनी हुई चीज़ मिटाएँ; Ctrl+Z से वापस', 'Delete the chosen thing; Ctrl+Z brings it back'], selTwDel: ['यह ट्यूबवेल हटाएँ', 'Remove this tube well'], selSpDel: ['यह GL बिंदु हटाएँ', 'Remove this level point'], selOvDel: ['यह आकृति हटाएँ', 'Remove this shape'],
    t2ScaleSet: ['एक पाइप की असली लंबाई से पूरे नक्शे का स्केल तय करें', 'Set the scale of the whole drawing from the true length of one pipe'], t2RoadWAll: ['यही चौड़ाई पहले से खिंची सड़कों पर भी लगाएँ', 'Give this width to the roads already drawn'],
    t2UlScale: ['पीछे लगे चित्र की असली चौड़ाई मीटर में दें', 'Enter the true width of the background picture in metres'], 'data-pipecol': ['नक्शे पर पाइप का रंग', 'Colour of the pipes on the map'],
    t2BuildLayoutBtn: ['खिंची सड़कों के साथ जंक्शन और पाइप अपने-आप बिछाएँ', 'Lay junctions and pipes along the drawn roads'], t2UndoLastRepairBtn: ['पिछली मरम्मत वापस लें', 'Undo the last repair'],
    // Population
    'data-cdel': ['यह जनगणना वर्ष हटाएँ', 'Remove this census year'], 'data-fit': ['वार्डों के गुणक ऐसे बदलें कि जोड़ पूरे शहर के अनुमान से मिले', 'Change the ward factors so that they add up to the whole town'], t3Pick: ['शहर की सूची में टिक लगाकर इस प्रोजेक्ट के वार्ड चुनें', "Tick this project's wards in the town list"],
    // Zoning
    t4RunSewerZone: ['सीवर को बाँटने के तरीके निकालकर तुलना करें', 'Work out ways to divide the sewers and compare them'], t4ExpSewerZoneDxf: ['ज़ोन का नक्शा DXF में निकालें', 'Save the zone map as DXF'],
    t4ToggleContours: ['नक्शे पर बराबर ऊँचाई की रेखाएँ दिखाएँ या छिपाएँ', 'Show or hide lines of equal ground level'],
    t4ModeStd: ['आबादी की सीमा से ज़ोन बनाएँ', 'Make zones by the limit of people'], t4ModeTank: ['हर टंकी अपना ज़ोन बनाए; नए ज़ोन एक तरफ से आगे बढ़ें', 'Each tank grows its zone; new zones go on from one side'], t4ModeElev: ['ज़मीन की ऊँचाई की पट्टियों से ज़ोन बनाएँ', 'Make zones by bands of ground level'],
    t4DrawBarrier: ['रेल, नदी जैसी रेखा खींचें जिसे ज़ोन पार न करे', 'Draw a line that zones do not cross, such as a railway or river'], t4DrawCrossing: ['बैरियर पर वह जगह बताएँ जहाँ से पाइप जा सके', 'Mark where pipes may pass a barrier'], t4DrawZoneLoop: ['घेरा बनाकर एक ज़ोन खुद तय करें', 'Fix one zone yourself by drawing round it'],
    t4ClearBarriers: ['सिर्फ़ बैरियर हटते हैं; क्रॉसिंग रहती हैं। Ctrl+Z से वापस', 'Removes the barriers only, crossings stay. Ctrl+Z brings them back'], t4ClearCrossings: ['सारी क्रॉसिंग हटाएँ; Ctrl+Z से वापस', 'Remove all crossings; Ctrl+Z brings them back'], t4ClearZoneLoops: ['हाथ से बने ज़ोन के घेरे हटाएँ; Ctrl+Z से वापस', 'Remove the zones drawn by hand; Ctrl+Z brings them back'],
    t4RunWaterZone: ['ऊपर की सेटिंग से शहर को ज़ोन और DMA में बाँटें', 'Divide the town into zones and DMAs with the settings above'], t4ExpZoneDxf: ['ज़ोन का नक्शा DXF में निकालें', 'Save the zone map as DXF'], t4MergeBtn: ['पहला चुना ज़ोन दूसरे में मिलाएँ', 'Join the first zone to the second'], t4PlaceOhts: ['सुझाई गई नई टंकियाँ नक्शे पर लगाएँ', 'Place the proposed new tanks on the map'],
    // Design
    t5ApplyBtn: ['आबादी से निकली मांग जंक्शनों पर बाँटें; पुरानी मांग बदल जाएगी', 'Share the demand of the people over the junctions; earlier demands are replaced'],
    t5RunSewerDes: ['सीवर के व्यास, ढलान और गहराई तय करें', 'Choose sizes, slopes and depths of the sewers'], t5RunWaterDes: ['दबाव और वेग की सीमा में सबसे किफ़ायती व्यास चुनें', 'Choose the most economical sizes within the limits of pressure and velocity'], t5OpenFlex: ['हर पाइप और जंक्शन की तालिका खोलें', 'Open the tables of pipes and junctions'],
    t5SwPlanDxf: ['सीवर का नक्शा DXF में निकालें', 'Save the sewer plan as DXF'], t5SwLsec: ['सीवर का लंबा काट देखें और निकालें', 'See and save the long section'], t5SwDpr: ['सीवर की मात्रा और लागत की Excel बनाएँ', 'Make the Excel file of sewer quantities and cost'],
    'data-addvfd': ['सुझाई जगह पर VFD बूस्टर पंप लगाएँ; फिर डिज़ाइन दोबारा चलाएँ', 'Put the VFD booster pump in at the proposed place; then run the design again'],
    'data-addprv': ['इस पाइप में दबाव घटाने वाला वाल्व लगाएँ', 'Put a pressure reducing valve into this pipe'],
    // Simulation
    t6FireHour: ['आग का पानी इसी एक घंटे में लिया जाएगा', 'The fire water is taken in this one hour'], t6ResetPat: ['CPHEEO manual वाले 24 गुणक वापस लाएँ', 'Go back to the 24 factors of the CPHEEO manual'], t6OpenPat: ['24 गुणकों की बड़ी तालिका खोलें', 'Open the table of the 24 factors'], t6PickExtra: ['किसी जंक्शन पर अलग से मांग जोड़ें, जैसे कोई फ़ैक्टरी', 'Add a separate demand at a junction, such as a factory'], t6PickFire: ['वह जंक्शन चुनें जहाँ से आग बुझाने का पानी लिया जाए', 'Choose the junction where fire water is taken'], t6ClearLoads: ['सारी अतिरिक्त और आग वाली मांग हटाएँ', 'Remove all extra and fire demands'],
    'data-loaddel': ['सिर्फ़ यह मांग हटाएँ', 'Remove this demand only'], t6RunSim: ['चुने समय के लिए दबाव और टंकियों का जलस्तर निकालें', 'Work out pressures and tank levels for the time chosen'], t6PlayBtn: ['घंटे-दर-घंटे नक्शे पर चलाकर देखें', 'Play it on the map hour by hour'],
    // Tank
    'data-captk': ['इस टंकी की क्षमता मांग से कैसे निकली, कदम-दर-कदम', 'How the capacity of this tank follows from the demand, step by step'],
    'data-designtk': ['इस टंकी की संरचना और सरिये का डिज़ाइन करें', 'Design the structure and steel of this tank'], t7AddCust: ['ऊपर लिखी क्षमता और ऊँचाई की टंकी डिज़ाइन करें', 'Design a tank of the capacity and height above'], t7All: ['जिन टंकियों का डिज़ाइन बाकी है, सब एक साथ करें', 'Design every tank that is still left'], t7ZoomSheet: ['नक्शा पूरी स्क्रीन में देखें', 'See the drawing on the full screen'],
    'data-ish=ga': ['पूरी टंकी और नींव का नक्शा', 'Drawing of the whole tank and its raft'], 'data-ish=container': ['पानी वाले हिस्से का नक्शा', 'Drawing of the container'], 'data-ish=stair': ['सीढ़ी का नक्शा', 'Drawing of the staircase'], 'data-ish=bbs': ['सरिये की कटाई की सूची', 'Bar bending schedule'],
    'data-msh=ga': ['पूरी टंकी और नींव का नक्शा', 'Drawing of the whole tank and its raft'], 'data-msh=container': ['पानी वाले हिस्से का नक्शा', 'Drawing of the container'], 'data-msh=stair': ['सीढ़ी का नक्शा', 'Drawing of the staircase'], 'data-msh=bbs': ['सरिये की कटाई की सूची', 'Bar bending schedule'],
    t7DlDxf: ['चारों नक्शे एक DXF में निकालें', 'Save the four drawings in one DXF'], t7DlBbs: ['सरिये की कटाई की सूची Excel में निकालें', 'Save the bar bending schedule as Excel'], t7DlCalc: ['डिज़ाइन की पूरी गणना निकालें', 'Save the full calculation'],
    izZOut: ['छोटा करें', 'Zoom out'], izZIn: ['बड़ा करें', 'Zoom in'], izZFit: ['पूरी sheet दिखाएँ', 'Show the whole sheet'], izZ200: ['दोगुना बड़ा', 'Twice the size'], izZ300: ['तिगुना बड़ा', 'Three times the size'],
    // Outputs
    t3Loss: ['टंकी से घर तक की हानि, ज़्यादा से ज़्यादा 10%; टंकी तक के पंपिंग मेन में 1%, WTP में 3% और कच्चे पानी की लाइन में 1% और जुड़ता है', 'Losses from the tank to the consumer, 10% at most; the pumping main to the tank has 1% more, the treatment plant 3% and the raw water main 1% on top'],
    t3CityPop: ['आग का पानी पूरे शहर की आबादी से निकलता है और फिर आबादी के हिसाब से बँटता है; जनगणना भरी हो तो खाली छोड़ें', 'The fire demand is that of the entire city, shared by population; leave empty when the census is entered'],
    selOhtAuto: ['टंकी की क्षमता उसके हिस्से की मांग से निकालना', 'Work out the tank\'s capacity from the demand it serves'], selOhtJoin: ['टंकी से सबसे पास के जंक्शन तक पाइप बनाना', 'Make a pipe from the tank to the nearest junction'],
    t8FullDpr: ['पूरी DPR की Excel: ज़ोन, टंकी, पाइप, पंप, लागत और रखरखाव', 'The full Excel estimate: zones, tanks, pipes, pumps, cost and upkeep'], t8DprXlsx: ['मात्रा और लागत की छोटी Excel', 'A short Excel file of quantities and cost'],
    t8HandBtn: ['चुनी टंकी का नेटवर्क चरण-दर-चरण हाथ से हल किया हुआ, छापने लायक', 'The network of one tank solved by hand, step by step, to print'], t5HandBtn: ['चुनी टंकी का नेटवर्क चरण-दर-चरण हाथ से हल किया हुआ, छापने लायक', 'The network of one tank solved by hand, step by step, to print'],
    t8PlanDxf: ['डिज़ाइन का नक्शा AutoCAD के लिए', 'The design plan for AutoCAD'], t8GeoPdfBtn: ['डिज़ाइन का नक्शा छापने के लिए', 'The design plan for printing'], t8LsecBtn: ['पाइप का लंबा काट देखें और निकालें', 'See and save the long section of a pipe line'], t8KmlBtn: ['Google Earth में देखने की file', 'A file for Google Earth'], t8InpBtn: ['EPANET में खोलने की file', 'A file for EPANET'],
    t8ExpSor: ['सारी दरें Excel में निकालें, वहाँ बदलें और फिर भरें', 'Save all rates as Excel, change them there and import them again'], t8ImpSor: ['बदली हुई दर-सूची भरें; इस और आगे के प्रोजेक्टों में लगेगी, पुराने नहीं बदलेंगे', 'Take in a changed rate list; used in this and later projects, earlier ones stay'], t8ResetSor: ['App की मूल दरों पर लौटें; पहले पूछेगा', "Go back to the app's own rates; asks first"],
    'data-open': ['यह file खोलें', 'Open this file'],
    // Windows
    kmPresetClean: ['सिर्फ़ पाइप, टंकी और ज़ोन लें', 'Take pipes, tanks and zones only'], kmPresetAll: ['सब कुछ लें', 'Take everything'], kmPresetPipes: ['सिर्फ़ पाइप लें', 'Take the pipes only'],
    cpTabWater: ['पेयजल के नियम', 'Rules for water supply'], cpTabSewer: ['सीवर के नियम', 'Rules for sewerage'],
    'data-cat=all': ['सारी सामग्री दिखाएँ', 'Show all materials'], 'data-cat=water': ['पेयजल की सामग्री दिखाएँ', 'Show materials for water'], 'data-cat=sewer': ['सीवर की सामग्री दिखाएँ', 'Show materials for sewers'], mlAddBtn: ['अपनी सामग्री जोड़ें', 'Add a material of your own'],
    updCancelBtn: ['Download रोकें', 'Stop the download'], vpModalCancelBtn: ['Download रोकें', 'Stop the download'], vpModalRemoveBtn: ['यह pack PC से हटाएँ', 'Remove this pack from the PC'],
    'data-vp-act': ['स्कैन पढ़ने में इसी model को काम में लें', 'Use this model for reading scans'], 'data-vp-del': ['यह model PC से हटाएँ', 'Remove this model from the PC'], 'data-vp-dl': ['यह model download करें', 'Download this model'],
    'data-aci=all': ['सारे रंगों की रेखाएँ लें', 'Take lines of every colour'], 'data-aci': ['सिर्फ़ इस रंग की रेखाएँ लें', 'Take lines of this colour only'],
    dxfSafeBridgeBtn: ['पास के कटे सिरे सावधानी से जोड़ें', 'Join near loose ends with care'], dxfQuickRescueBtn: ['टूटी रेखाओं वाले नक्शे के लिए; दूर के सिरे भी जोड़ता है', 'For drawings with broken lines; joins ends that lie further apart'],
    dxfApplyScaleBtn: ['सुझाया गया स्केल लगाएँ', 'Use the scale suggested'], dxfResetOptBtn: ['App की चुनी सेटिंग पर लौटें', "Go back to the app's own settings"],
    'data-csidx': ['नक्शे पर यहाँ जाएँ', 'Go to this on the map'], 'data-klexp': ['अंदर की layers खोलें या बंद करें', 'Open or fold the layers inside'],
    selBarMoveZoneBtn: ['चुने जंक्शन दूसरे ज़ोन में डालें', 'Put the chosen junctions into another zone'], selBarDelBtn: ['चुनी हुई चीज़ें मिटाएँ; Ctrl+Z से वापस', 'Delete what is chosen; Ctrl+Z brings it back'], selBarZoomBtn: ['चुनी हुई चीज़ें पास से देखें', 'Zoom to what is chosen'], selBarClearBtn: ['चुनाव छोड़ें (Esc)', 'Let go of the choice (Esc)']
  };

  // Titles written into the page in one language only, in both
  const TITLES = [
    ['नया version देखें', 'Check for updates', 'अपडेट जाँचें / Check for Updates'], ['नक्शा छोटा करें', 'Zoom out', 'Zoom Out', 'Zoom Out (−)'], ['नक्शा बड़ा करें', 'Zoom in', 'Zoom In', 'Zoom In (+)'],
    ['हल्का / गहरा रंग', 'Light / dark theme', 'Light / Dark Theme'], ['बड़ा करें / पहले जैसा', 'Expand / restore', 'Expand / Restore'], ['हटाया पिन वापस लाएँ (Ctrl+Y)', 'Bring the removed pin back (Ctrl+Y)'],
    ['सभी दिखाएँ', 'Show all'], ['सभी छिपाएँ', 'Hide all'], ['रीसेट करें', 'Reset'], ['छिपाएँ', 'Hide'], ['इस स्थान पर जाएँ', 'Go to this place'], ['KML लेयर्स दिखाएँ', 'Show the KML layers'],
    ['पिन से चौराहा मिलाएँ: पहले नेटवर्क पर, फिर नक्शे के उसी चौराहे पर click करें', 'Match a crossing with pins: click it on the network, then the same one on the map', 'पिन से चौराहा मिलाएँ: 1st क्लिक नेटवर्क पर → 2nd क्लिक मैप के चौराहे पर (पिन को ड्रैग करके खिसकाएँ या राइट-क्लिक से हटाएँ)'],
    ['दो बिंदुओं की असली दूरी से स्केल तय करें', 'Set the scale from the true distance of two points', '2-Point Scale Calibration (2 बिंदुओं से स्केल सेट करें)'],
    ['एक जैसे निशान (भवन, मंदिर, हैंडपंप) चुनकर एक साथ हटाएँ', 'Pick marks that look alike (buildings, hand pumps) and remove them together', 'एक जैसे गुच्छे (भवन/मंदिर/हैंडपंप/तालाब) चुनें व एक साथ हटाएँ (नाला/क्रॉसिंग सुरक्षित)'],
    ['आख़िरी पिन हटाएँ (Ctrl+Z)', 'Remove the last pin (Ctrl+Z)', 'आख़िरी पिन Undo करें (Ctrl+Z)'], ['खिड़की का आकार बदलें', 'Size of the window', 'Window Size (Compact / Medium / Large)'],
    ['मूल PDF / DXF नक्शा साथ की खिड़की में देखें', 'See the original PDF / DXF in a window beside', 'Show Original PDF/DXF Live Window'],
    ['स्केल न बदले, सिर्फ़ खिसके और घूमे', 'Keep the scale: only move and turn', 'Rigid 1:1 स्केल लॉक (बिना खिंचाव केवल Move + Rotate)'], ['शुरू की स्क्रीन पर जाएँ', 'Go to the start screen', 'Return to Home Screen'],
    ['ज़ूम बदलें', 'Change the zoom', 'Reset / Cycle Zoom'], ['नीचे छिपाएँ', 'Minimise', 'Minimize'], ['बड़ा करें / पहले जैसा', 'Maximise / restore', 'Maximize / Restore'], ['बंद करें', 'Close', 'Close'], ['साफ़ करें', 'Clear', 'Clear'],
    ['पढ़े गए नेटवर्क को मूल नक्शे पर रखकर जाँचें', 'Check the network laid over the original drawing', 'Interactive HTML5 Visual QA Overlay'], ['Google Maps से copy किया Lat, Lng भरें', 'Paste Lat, Lng copied from Google Maps', 'Google Maps से Lat, Lng पेस्ट करें'],
    ['सही जगह वाली PDF निकालें', 'Save a PDF that knows its place on the earth', 'Georeferenced Vector GeoPDF एक्सपोर्ट'], ['सही जगह वाली DXF (UTM) निकालें', 'Save a DXF in UTM coordinates', 'Georeferenced UTM DXF एक्सपोर्ट'], ['Google Earth की file निकालें', 'Save a file for Google Earth', 'Georeferenced KML एक्सपोर्ट'],
    ['जगह बैठाना बंद करें', 'Stop placing the drawing', 'Georef मोड बंद करें'], ['EPANET की file निकालें', 'Save a file for EPANET', 'Export EPANET 2.2 .inp'], ['SWMM की file निकालें', 'Save a file for SWMM', 'Export EPA SWMM 5 .inp'], ['साफ़ layers वाली DXF निकालें', 'Save a DXF with clean layers', 'Export Clean Layered DXF'],
    ['नक्शे को खिसकाकर, घुमाकर या खींचकर सही जगह बैठाएँ', 'Move, turn or stretch the drawing to its true place', 'Canvas पर Move / Rotate / Stretch करके Georef करें'], ['जगह या नक्शे का पता हाथ से भरें', 'Enter the place or a map address yourself', 'Custom XYZ URL / Manual Georef']
  ];

  /** The tip for a button, given a way to read its attributes; null when there is none. */
  function tipFor(get) {
    const id = get('id');
    if (id && TIPS[id]) return TIPS[id];
    for (const a of ATTRS) {
      const v = get(a);
      if (v === null || v === undefined) continue;
      if (TIPS[`${a}=${v}`]) return TIPS[`${a}=${v}`];
      if (TIPS[a]) return TIPS[a];
    }
    return null;
  }

  const ours = new WeakMap(); // button -> the title we gave it, so that a title set by the app is left alone
  function apply(host) {
    const hi = root.WL.State && root.WL.State.store.lang === 'hi';
    host.querySelectorAll('button').forEach((b) => {
      const now = b.getAttribute('title');
      const t = now && ours.get(b) !== now ? TITLES.find((x) => x.includes(now)) : tipFor((a) => b.getAttribute(a)) || TITLES.find((x) => x.includes(now));
      if (!t) return;
      const text = t[hi ? 0 : 1];
      if (now !== text) b.setAttribute('title', text);
      ours.set(b, text);
    });
  }

  /** Give tips to what is on the page now and to whatever is drawn later. */
  function start(doc) {
    let due = false;
    const again = () => { if (due) return; due = true; setTimeout(() => { due = false; apply(doc); }, 60); };
    apply(doc);
    new MutationObserver(again).observe(doc.body, { childList: true, subtree: true });
    if (root.WL.State && root.WL.State.bus) root.WL.State.bus.on('lang:changed', again);
  }

  return { TIPS, tipFor, apply, start };
});
