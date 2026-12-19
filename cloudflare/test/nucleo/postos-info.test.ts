import { describe, expect, it } from "vitest";
import { infoPosto } from "../../src/nucleo/postos-info.js";

describe("informações do posto pelo nome da pasta", () => {
  it("separa cidade, tipo, situação e acha o país", () => {
    expect(infoPosto("Roma (E)")).toEqual({ cidade: "Roma", pais: "Itália", tipo: "E", situacao: "" });
    expect(infoPosto("Caracas (CG) - Inativo")).toEqual({ cidade: "Caracas", pais: "Venezuela", tipo: "CG", situacao: "Inativo" });
    expect(infoPosto("Vancouver CG")).toMatchObject({ cidade: "Vancouver", pais: "Canadá", tipo: "CG" });
    expect(infoPosto("DELBRASGEN (D)")).toMatchObject({ pais: "Suíça", tipo: "D" });
    expect(infoPosto("Helsinque")).toMatchObject({ cidade: "Helsinque", pais: "Finlândia", tipo: "" });
    expect(infoPosto("Saint Georges de l'Oyapock (C)")).toMatchObject({ pais: "França", tipo: "C" });
    expect(infoPosto("Saint Georges (E)").pais).toBe("Granada");
  });

  it("reconhece o país de todos os postos da coleta de 19/12/2026", () => {
    const nomes = "Abidja (E)|Abu Dhabi (E)|Abuja (E)|Acra (E)|Adis Abeba (E)|Ama (E)|Amsterdã (CG)|Ancara (E)|Argel (E)|Artigas (VC)|Assunção (CG)|Assunção (E)|Astana (E)|Atenas (E)|Atlanta (CG)|Bagdá (E)|Baku (E)|Bamako (E)|Bangkok (E)|Barcelona (CG)|Basseterre (E) - Inativo|Beirute (E)|Belgrado (E)|Belmopan (E)|Berlim (E)|Berna (E)|Bissau (E)|Bogotá (E)|Boston (CG)|Bratislava (E)|Brazzaville (E)|Bridgetown (E)|Bruxelas (CG)|Bruxelas (D)|Bruxelas (E)|Bucareste (E)|Budapeste (E)|Buenos Aires (CG)|Buenos Aires (E)|Caiena (CG)|Cairo (E)|Camberra (E)|Cantão (CG)|Caracas (CG) - Inativo|Caracas (E)|Cartum (E) - Extinto|Castries (E)|Chengdu (CG)|Chicago (CG)|Chuí (C)|Cidade do Cabo (CG)|Ciudad Guayana (C) - Extinto|Ciudad del Este (CG)|Cobija (C)|Cochabamba (CG)|Colombo (E)|Conacri|Concepción (VC)|Copenhague (E)|Cotonou (E)|Córdoba (CG)|DELBRASAIEA (D)|DELBRASGEN (D)|DELBRASOMC (D)|DESARMS (D)|Daca (E)|Dacar (E)|Damasco (E)|Dar es Salaam (E)|Doha (E)|Dublin (E)|Díli (E)|Edimburgo (CG)|Encarnación (VC)|Estocolmo (E)|Faro (CG)|Frankfurt (CG)|Freetown (E) - Extinto|Gaborone (E)|Genebra (CG)|Georgetown (E)|Guatemala (E)|Guayaramerin (C)|Haia (E)|Hamamatsu (CG)|Hanói (E)|Harare (E)|Hartford (CG)|Havana (E)|Helsinque|Hong Kong (CG)|Houston (CG)|Iaundê (E)|Ierevan (E)|Iquitos (C)|Islamabad (E)|Istambul (CG)|Jacarta (E)|Katmandu (E)|Kiev (E)|Kigali (E)|Kingston (E)|Kingstown (E)|Kinshasa (E)|Kuaite (E)|Kuala Lumpur (E)|La Paz (E)|Lagos (CG)|Lethem (VC)|Letícia (VC)|Libreville (E)|Lilongue (E) - Inativo|Lima (E)|Lisboa (CG)|Lisboa (D)|Lisboa (E)|Liubliana (E)|Lomé (E)|Londres (CG)|Londres (E)|Los Angeles (CG)|Luanda (E)|Lusaca (E)|Madri (CG)|Madri (E)|Malabo (E)|Manama (E)|Manila (E)|Manágua (E)|Maputo (E)|Marselha (CG)|Mascate (E)|Mendoza (CG)|Miami (CG)|Milão (CG)|Minsk (E)|Monróvia (E) - Extinto|Montevidéu (CG)|Montevidéu (D)|Montevidéu (E)|Montreal (CG)|Montreal (D)|Moscou (E)|Mumbai (CG)|Munique (CG)|México (CG)|México (E)|Nagóia (CG)|Nairobi (E)|Nassau (E)|Nicósia (E)|Nouakchott (E)|Nova Delhi (E)|Nova York (CG)|Nova York (D)|Nova York (EF)|Orlando (VC)|Oslo (E)|Ottawa (E)|Panamá (E)|Paramaribo (E)|Paris (CG)|Paris (D)|Paris (E)|Paso de los Libres (C)|Pedro Juan Caballero (C)|Pequim (E)|Phnom Penh (E)|Port of Spain (E)|Porto (CG)|Porto Príncipe (E)|Praga (E)|Praia (E)|Pretória (E)|Puerto Ayacucho (VC) - Extinto|Puerto Iguazu (C)|Puerto Quijarro (C)|Pyongyang (E)|Quito (E)|Rabat (E)|Ramala (ER)|Riade (E)|Rio Branco (VC)|Rivera (CG)|Roma (CG)|Roma (D)|Roma (E)|Roseau (E)|Saint Georges (E)|Saint Georges de l'Oyapock (C)|Saint Johns (E) - Extinto|Salto do Guaira (C)|Santa Cruz de La Sierra (CG)|Santa Elena de Uairén (VC)|Santiago (CG)|Santiago (E)|Sao jose (E)|Sarajevo (E)|Seul (E)|Singapura (E)|Sydney (CG)|São Domingos (E)|São Francisco (CG)|São Salvador (E)|São Tomé (E)|Sófia (E)|Taipé (EC)|Talin (E)|Tbilisi (E)|Teerã (E)|Tegucigalpa (E)|Tel Aviv (E)|Tirana (E)|Toronto (CG)|Trípoli (E) - Extinto|Tóquio (CG)|Tóquio (E)|Túnis (E)|Uagadugu (E)|Vancouver CG|Varsóvia (E)|Vaticano (E)|Viena (E)|Washington (CG)|Washington (D)|Washington (E)|Wellington (E)|Windhoek (E)|Xangai (CG)|Yangon (E)|Zagreb (E)|Zurique (CG)".split("|");
    expect(nomes).toHaveLength(232);
    expect(nomes.filter((n) => !infoPosto(n).pais)).toEqual([]);
  });
});

import { dependenciaArquivo } from "../../src/nucleo/postos-info.js";
describe("dependência pelo nome da planilha", () => {
  it("reconhece chancelaria, residência e centro cultural", () => {
    expect(dependenciaArquivo("Postos/Roma (E)/Patrim_Roma_E_Chancelaria.xlsx")).toBe("Chancelaria");
    expect(dependenciaArquivo("Postos/Lisboa (E)/Patrim_Lisboa_e_residencia.xlsx")).toBe("Residência");
    expect(dependenciaArquivo("Postos/Moscou (E)/RES - INVENTÁRIO 1.xlsx")).toBe("Residência");
    expect(dependenciaArquivo("Postos/Moscou (E)/CH - INVENTÁRIO 1.xlsx")).toBe("Chancelaria");
    expect(dependenciaArquivo("Patrim_Mexico_E_CCBM.xlsx")).toBe("Centro cultural");
    expect(dependenciaArquivo("Patrim_buenos_aires_e_CCBA.xlsx")).toBe("Centro cultural");
    expect(dependenciaArquivo("Patrim_maputo_e_centro_cultural.xlsx")).toBe("Centro cultural");
    expect(dependenciaArquivo("Patrim_assuncao_e_ceb.xlsx")).toBe("Centro cultural");
    expect(dependenciaArquivo("Patrim_nova_york_d.xlsx")).toBe("Outras");
  });
});

import { textoBuscaPais } from "../../src/nucleo/postos-info.js";
describe("busca de país", () => {
  it("acha pelo apelido ou sigla", () => {
    expect(textoBuscaPais("Estados Unidos")).toContain("eua");
    expect(textoBuscaPais("Reino Unido")).toContain("inglaterra");
    expect(textoBuscaPais("Itália")).toContain("italia");
  });
});
