const mysql = require('mysql2/promise');

async function setupDatabase() {
    try {
        // First, connect without specifying a database
        const connection = await mysql.createConnection({
            host: 'localhost',
            user: 'root',
            password: '2006'
        });

        console.log('✅ Connected to MySQL');

        // Create database if it doesn't exist (use format() for non-prepared statements)
        await connection.query(`CREATE DATABASE IF NOT EXISTS fake_detection_db`);
        console.log('✅ Database created or already exists');

        // Switch to the database
        await connection.query(`USE fake_detection_db`);

        // Create users table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) UNIQUE NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('✅ Users table created or already exists');

        // Create scans table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS scans (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                product_name VARCHAR(255),
                company_name VARCHAR(255),
                ocr_text LONGTEXT,
                health_score INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Scans table created or already exists');

        // Create nutrition_facts table
        await connection.query(`
            CREATE TABLE IF NOT EXISTS nutrition_facts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                scan_id INT NOT NULL UNIQUE,
                calories DECIMAL(10, 2),
                carbs DECIMAL(10, 2),
                protein DECIMAL(10, 2),
                fats DECIMAL(10, 2),
                sugar DECIMAL(10, 2),
                sodium DECIMAL(10, 2),
                FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Nutrition_facts table created or already exists');

        // Create chat_messages table for AI chat per scan
        await connection.query(`
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INT AUTO_INCREMENT PRIMARY KEY,
                scan_id INT NULL,
                user_id INT NOT NULL,
                role ENUM('user','assistant') NOT NULL,
                message LONGTEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Chat_messages table created or already exists');

        await connection.end();
        console.log('\n✅ Database setup complete! Your app is ready to use.');
        process.exit(0);
    } catch (error) {
        console.error('❌ Database Setup Error:', error.message);
        process.exit(1);
    }
}

setupDatabase();
