import type { Profile } from "./types.ts";

export const acceptedCities = ["Osasco", "São Paulo", "Barueri", "Carapicuíba"];

export const profiles: Profile[] = [
  {
    id: "backend",
    resume: "Backend Java",
    queries: ["java junior", "desenvolvedor java", "estagio java", "desenvolvedor backend junior", "trainee java", "backend estagio"],
    terms: ["java", "spring", "backend", "back-end", "back end"],
    skills: [
      "java", "spring boot", "spring security", "jpa", "hibernate", "jwt", "api rest",
      "sql", "mariadb", "mysql", "flyway", "junit", "mockito", "docker", "git",
      "github actions", "maven", "swagger", "typescript"
    ]
  },
  {
    id: "suporte",
    resume: "Suporte de TI",
    queries: ["help desk", "suporte tecnico", "assistente de ti", "estagio suporte", "analista de suporte junior", "tecnico de suporte junior"],
    terms: [
      "help desk", "helpdesk", "service desk", "suporte tecnico", "suporte de ti",
      "suporte ti", "analista de suporte", "tecnico de suporte", "it support", "assistente de ti"
    ],
    skills: [
      "hardware", "manutencao", "linux", "redes de computadores",
      "pacote office", "excel", "power bi", "aws"
    ]
  },
  {
    id: "aprendiz",
    resume: "Jovem Aprendiz Administração",
    queries: ["jovem aprendiz administrativo", "jovem aprendiz ti", "aprendiz administrativo", "aprendiz tecnologia"],
    terms: ["aprendiz"],
    skills: ["administrativo", "backoffice", "excel", "power bi", "pacote office"]
  }
];
