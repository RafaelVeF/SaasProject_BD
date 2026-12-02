import os
from pathlib import Path

# --- CONFIGURATION ---
DOSSIER_SOURCE = "."  # "." signifie le dossier actuel. Remplace par ex. par "./mon-projet"
FICHIER_SORTIE = "projet_complet.txt"

# Dossiers à ignorer complètement
DOSSIERS_A_IGNORER = {
    "node_modules", ".git", "__pycache__", ".venv", "venv", "env",
    ".idea", ".vscode", "dist", "build", ".next", "coverage", "vendor"
}

# Extensions de fichiers binaires ou inutiles à ignorer
EXTENSIONS_A_IGNORER = {
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp",
    ".pdf", ".zip", ".tar", ".gz", ".rar", ".exe", ".dll", ".so",
    ".pyc", ".pyo", ".class", ".lock", ".log", ".sqlite", ".db",
    ".mp3", ".mp4", ".woff", ".woff2", ".ttf", ".eot"
}

# Fichiers spécifiques à ignorer
FICHIERS_A_IGNORER = {
    FICHIER_SORTIE,
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    ".DS_Store"
}

def exporter_projet(dossier_racine, fichier_sortie):
    racine = Path(dossier_racine).resolve()
    compteur_fichiers = 0

    with open(fichier_sortie, "w", encoding="utf-8") as out:
        for root, dirs, files in os.walk(racine):
            # Modifie 'dirs' sur place pour empêcher os.walk d'entrer dans les dossiers ignorés
            dirs[:] = [d for d in dirs if d not in DOSSIERS_A_IGNORER and not d.startswith(".")]
            
            # Tri alphabétique pour un rendu propre
            dirs.sort()
            files.sort()

            for file in files:
                if file in FICHIERS_A_IGNORER:
                    continue

                chemin_complet = Path(root) / file
                
                # Ignorer selon l'extension
                if chemin_complet.suffix.lower() in EXTENSIONS_A_IGNORER:
                    continue

                # Calcul du chemin relatif (ex: src/unautreRep/fichier.js)
                chemin_relatif = chemin_complet.relative_to(racine)

                try:
                    with open(chemin_complet, "r", encoding="utf-8") as f:
                        contenu = f.read()
                    
                    # Écriture formatée dans le fichier de sortie
                    out.write(f"{'='*60}\n")
                    out.write(f"{chemin_relatif.as_posix()}\n")
                    out.write(f"{'='*60}\n\n")
                    out.write(contenu)
                    out.write("\n\n\n")
                    
                    compteur_fichiers += 1
                except UnicodeDecodeError:
                    # Sécurité : ignore silencieusement tout autre fichier binaire non listé
                    print(f"[Ignoré - Binaire] {chemin_relatif}")
                except Exception as e:
                    print(f"[Erreur] Impossible de lire {chemin_relatif} : {e}")

    print(f"Terminé ! {compteur_fichiers} fichiers exportés dans '{fichier_sortie}'.")

if __name__ == "__main__":
    exporter_projet(DOSSIER_SOURCE, FICHIER_SORTIE)