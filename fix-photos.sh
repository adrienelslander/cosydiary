#!/bin/bash

echo "🔧 Correction de la synchronisation des photos"
echo "=============================================="
echo ""

# Exécuter la correction SQL
echo "1️⃣ Correction de la base de données..."
mysql -u cosyuser -p CosyDiary < fix-photos-sync-now.sql

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ Base de données corrigée !"
    echo ""
    echo "2️⃣ MAINTENANT, FAITES CECI :"
    echo ""
    echo "   Sur VOTRE ordinateur :"
    echo "   → Allez sur http://localhost:45000/debug.html"
    echo "   → Cliquez sur 'Vider le localStorage'"
    echo "   → Reconnectez-vous"
    echo ""
    echo "   Demandez à VOTRE COPINE :"
    echo "   → D'ouvrir la console (F12)"
    echo "   → De taper : localStorage.clear()"
    echo "   → De se reconnecter"
    echo ""
    echo "3️⃣ Redémarrez le serveur :"
    echo "   npm start"
    echo ""
    echo "4️⃣ Testez :"
    echo "   → Uploadez une photo"
    echo "   → Vérifiez qu'elle apparaît chez vous deux"
    echo ""
    echo "✅ Les photos seront synchronisées !"
else
    echo ""
    echo "❌ Erreur lors de la correction"
    echo "Essayez manuellement : mysql -u cosyuser -p CosyDiary < fix-photos-sync-now.sql"
fi

