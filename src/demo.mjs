// Every name, listing and catalogue ID in this fixture is fictional.
export const DEMO = `idArticle;cardmarketId;Name;Expansion Code;Collector Number;Foil;Language;Condition;Quantity;Price;Currency;Location
A-021;91001;Juniper Warden;WDS;17;No;English;NM;4;1,20;EUR;A1
A-022;91002;Copperwing;WDS;34;Yes;ES;Excellent;2;3,90;EUR;A1
A-023;91003;Lantern Grove;WDS;55;No;ES;NM;8;0,35;EUR;A2
A-024;91004;Tidal Archivist;SEA;102;No;EN;NM;2;;EUR;B1
A-025;91005;Winter Beacon;SKY;3;Yes;EN;NM;1;9,50;EUR;B1
A-026;91006;Cobalt Courier;SKY;81;No;EN;EX;-1;0,90;EUR;C3
A-027;91007;Solar Garden;SKY;97;No;ES;GD;5;1,25;EUR;C4
A-028;91008;Velvet Harbor;SEA;129;No;EN;NM;2;4,40;EUR;C5
A-029;91009;Amber Wyvern;WDS;107;No;EN;NM;3;2,25;EUR;C6
A-030;91010;Pearl Lantern;SEA;150;No;ES;NM;4;1,70;EUR;D1`;

export const DEMO_CATALOG = [
  ['91001','Juniper Warden','WDS','17'], ['91002','Copperwing','WDS','34'],
  ['91003','Lantern Grove','WDS','55'], ['91004','Tidal Archivist','SEA','102'],
  ['91005','Winter Beacon','SKY','3'], ['91006','Cobalt Courier','SKY','81'],
  ['91007','Solar Garden','SKY','97'], ['91008','Velvet Harbor','SEA','129'],
  ['91009','Amber Wyvern','WDS','107'], ['91010','Pearl Lantern','SEA','150']
].map(([productId,name,setCode,number]) => ({
  productId, name, setCode, number,
  finishes: productId === '91005' ? ['nonfoil'] : ['nonfoil', 'foil']
}));
