#!/bin/bash

# Script d'installation et de configuration de Cosy Diary
# Version 4.0 - Avec isolation par couple

echo "=================================="
echo "  Cosy Diary - Installation v4.0"
echo "=================================="
echo ""

# Couleurs pour les messages
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Fonction pour afficher un message de succès
success() {
    echo -e "${GREEN}✓${NC} $1"
}

# Fonction pour afficher un avertissement
warning() {
    echo -e "${YELLOW}⚠${NC} $1"
}

# Fonction pour afficher une erreur
error() {
    echo -e "${RED}✗${NC} $1"
}

# Vérifier si Node.js est installé
echo "Vérification des prérequis..."
if ! command -v node &> /dev/null; then
    error "Node.js n'est pas installé. Veuillez installer Node.js 14+ avant de continuer."
    exit 1
fi
success "Node.js $(node --version) détecté"

# Vérifier si MySQL/MariaDB est installé
if ! command -v mysql &> /dev/null; then
    error "MySQL/MariaDB n'est pas installé. Veuillez l'installer avant de continuer."
    exit 1
fi
success "MySQL/MariaDB détecté"

echo ""
echo "=================================="
echo "  Installation des dépendances"
echo "=================================="
echo ""

# Installer les dépendances npm
if [ -f "package.json" ]; then
    npm install
    if [ $? -eq 0 ]; then
        success "Dépendances npm installées"
    else
        error "Erreur lors de l'installation des dépendances npm"
        exit 1
    fi
else
    error "package.json introuvable"
    exit 1
fi

echo ""
echo "=================================="
echo "  Configuration de l'environnement"
echo "=================================="
echo ""

# Créer le fichier .env s'il n'existe pas
if [ ! -f ".env" ]; then
    echo "Création du fichier .env..."
    cp .env.example .env

    # Générer un JWT secret aléatoire
    JWT_SECRET=$(openssl rand -base64 32)

    # Mettre à jour le .env avec le secret généré
    if [[ "$OSTYPE" == "darwin"* ]]; then
        # macOS
        sed -i '' "s/very_secure_random_secret_key_change_this/$JWT_SECRET/" .env
    else
        # Linux
        sed -i "s/very_secure_random_secret_key_change_this/$JWT_SECRET/" .env
    fi

    success "Fichier .env créé avec un JWT secret généré"
    warning "Veuillez modifier le fichier .env avec vos paramètres de base de données"
else
    warning "Le fichier .env existe déjà. Configuration non modifiée."
fi

echo ""
echo "=================================="
echo "  Configuration de la base de données"
echo "=================================="
echo ""

read -p "Voulez-vous configurer la base de données maintenant? (o/N) " -n 1 -r
echo
if [[ $REPLY =~ ^[Oo]$ ]]; then
    read -p "Nom d'utilisateur MySQL root : " MYSQL_ROOT_USER
    read -sp "Mot de passe MySQL root : " MYSQL_ROOT_PASS
    echo

    read -p "Nom de la base de données (CosyDiary) : " DB_NAME
    DB_NAME=${DB_NAME:-CosyDiary}

    read -p "Nom d'utilisateur pour l'application (cosyuser) : " DB_USER
    DB_USER=${DB_USER:-cosyuser}

    read -sp "Mot de passe pour l'utilisateur de l'application : " DB_PASS
    echo

    # Créer la base de données et l'utilisateur
    echo "Création de la base de données..."
    mysql -u "$MYSQL_ROOT_USER" -p"$MYSQL_ROOT_PASS" <<EOF
CREATE DATABASE IF NOT EXISTS $DB_NAME CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
GRANT ALL PRIVILEGES ON $DB_NAME.* TO '$DB_USER'@'localhost';
FLUSH PRIVILEGES;
EOF

    if [ $? -eq 0 ]; then
        success "Base de données créée"

        # Importer le schéma
        echo "Importation du schéma..."
        mysql -u "$DB_USER" -p"$DB_PASS" "$DB_NAME" < schema.sql

        if [ $? -eq 0 ]; then
            success "Schéma importé avec succès"
        else
            error "Erreur lors de l'importation du schéma"
        fi

        # Mettre à jour le fichier .env
        if [[ "$OSTYPE" == "darwin"* ]]; then
            # macOS
            sed -i '' "s/DB_NAME=.*/DB_NAME=$DB_NAME/" .env
            sed -i '' "s/DB_USER=.*/DB_USER=$DB_USER/" .env
            sed -i '' "s/DB_PASSWORD=.*/DB_PASSWORD=$DB_PASS/" .env
        else
            # Linux
            sed -i "s/DB_NAME=.*/DB_NAME=$DB_NAME/" .env
            sed -i "s/DB_USER=.*/DB_USER=$DB_USER/" .env
            sed -i "s/DB_PASSWORD=.*/DB_PASSWORD=$DB_PASS/" .env
        fi

        success "Fichier .env mis à jour"
    else
        error "Erreur lors de la création de la base de données"
    fi
else
    warning "Configuration de la base de données ignorée. N'oubliez pas de :"
    echo "  1. Créer la base de données manuellement"
    echo "  2. Importer le schéma : mysql -u user -p database < schema.sql"
    echo "  3. Mettre à jour le fichier .env"
fi

echo ""
echo "=================================="
echo "  Création du dossier uploads"
echo "=================================="
echo ""

if [ ! -d "public/uploads" ]; then
    mkdir -p public/uploads
    success "Dossier public/uploads créé"
else
    warning "Le dossier public/uploads existe déjà"
fi

echo ""
echo "=================================="
echo "  Installation terminée!"
echo "=================================="
echo ""
success "Cosy Diary v4.0 est prêt à être utilisé"
echo ""
echo "Pour démarrer le serveur :"
echo "  npm start"
echo ""
echo "Le serveur sera accessible sur :"
echo "  http://localhost:45000"
echo ""
warning "N'oubliez pas de vérifier et ajuster le fichier .env si nécessaire"
echo ""

