#!/bin/bash

# =====================================================
# Reset complet de Cosy Diary
# Supprime la base de données ET les fichiers uploadés
# =====================================================

echo "🗑️  Reset complet de Cosy Diary"
echo "================================="
echo ""
echo "⚠️  ATTENTION : Cette opération va :"
echo "  - Supprimer TOUTES les données de la base"
echo "  - Supprimer TOUTES les photos uploadées"
echo "  - Recréer une base de données vierge"
echo ""
read -p "Êtes-vous VRAIMENT sûr ? (tapez 'OUI' pour confirmer) : " confirm

if [ "$confirm" != "OUI" ]; then
    echo "❌ Opération annulée"
    exit 0
fi

echo ""
echo "📊 Reset de la base de données..."

# Reset de la base de données
mysql -u cosyuser -p CosyDiary < reset-database.sql

if [ $? -eq 0 ]; then
    echo "✅ Base de données recréée"
else
    echo "❌ Erreur lors du reset de la base de données"
    exit 1
fi

echo ""
echo "🗑️  Nettoyage des fichiers uploadés..."

# Supprimer les photos uploadées (sauf .gitkeep si présent)
if [ -d "public/uploads" ]; then
    find public/uploads -type f ! -name '.gitkeep' -delete
    echo "✅ Photos supprimées"
else
    echo "⚠️  Dossier uploads non trouvé"
fi

echo ""
echo "🧹 Nettoyage du localStorage (instructions)..."
echo ""
echo "Pour terminer le reset complet, visitez :"
echo "  http://localhost:45000/debug.html"
echo ""
echo "Et cliquez sur 'Vider le localStorage'"
echo ""
echo "================================="
echo "✅ Reset terminé !"
echo "================================="
echo ""
echo "Vous pouvez maintenant :"
echo "  1. Redémarrer le serveur : npm start"
echo "  2. Créer un nouveau compte sur : http://localhost:45000/register.html"
echo ""

