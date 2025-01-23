const express = require("express");
const bodyParser = require("body-parser");
const mysql = require("mysql2");
const app = express();
const PORT = 45000;

app.use(express.static(__dirname));
app.use(bodyParser.json());

const db = mysql.createConnection({
    host: 'localhost',
    user: 'cosyuser',
    password: 'password',
    database: 'CosyDiary'
});

db.connect((err) => {
    if (err) {
        console.error('Error connecting to MariaDB:', err);
        return;
    }
    console.log('Connected to MariaDB');
});

app.get("/activities", (req, res) => {
    const {title} = req.query;
    let query = 'SELECT * FROM activities';
    const queryParams = [];
    if (title) {
        query += ' WHERE LOWER(activite) LIKE ?';
        queryParams.push(`%${title.toLowerCase()}%`);
    }
    query += ' ORDER BY date DESC';
    db.query(query, queryParams, (err, results) => {
        if (err) {
            console.error('Error fetching activities:', err);
            res.status(500).send('Error fetching activities');
            return;
        }
        res.json(results);
    });
});

app.get("/activities/count", (req, res) => {
    const query = 'SELECT COUNT(*) AS count FROM activities';
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching activity count:', err);
            res.status(500).send('Error fetching activity count');
            return;
        }
        res.json(results[0]);
    });
});

app.post("/activities", (req, res) => {
    const newActivity = req.body;
    const query = 'INSERT INTO activities (activite, ressenti, date, heure, lieu) VALUES (?, ?, ?, ?, ?)';
    db.query(query, [newActivity.activite, newActivity.ressenti, newActivity.date, newActivity.heure, newActivity.lieu], (err, result) => {
        if (err) {
            console.error('Error adding activity:', err);
            res.status(500).send('Error adding activity');
            return;
        }
        newActivity.id = result.insertId;
        res.status(201).json(newActivity);
    });
});

app.put("/activities/:id", (req, res) => {
    const {id} = req.params;
    const updatedActivity = req.body;
    const query = 'UPDATE activities SET activite = ?, ressenti = ?, date = ?, heure = ?, lieu = ? WHERE id = ?';
    db.query(query, [updatedActivity.activite, updatedActivity.ressenti, updatedActivity.date, updatedActivity.heure, updatedActivity.lieu, id], (err) => {
        if (err) {
            console.error('Error updating activity:', err);
            res.status(500).send('Error updating activity');
            return;
        }
        res.json(updatedActivity);
    });
});

app.delete("/activities/:id", (req, res) => {
    const {id} = req.params;
    const query = 'DELETE FROM activities WHERE id = ?';
    db.query(query, [id], (err) => {
        if (err) {
            console.error('Error deleting activity:', err);
            res.status(500).send('Error deleting activity');
            return;
        }
        res.status(204).send();
    });
});

app.listen(PORT, () => {
    console.log(`Server listening on http://82.65.26.40:${PORT}`);
});