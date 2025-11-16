const mysql = require('mysql2/promise');

async function testConnection() {
    try {
        const pool = mysql.createPool({
            host: 'localhost',
            user: 'root',
            password: '2006',
            database: 'food_label_analyzer',
        });

        const connection = await pool.getConnection();
        console.log('✅ Database connection successful!');
        
        // Test query to check tables exist
        const [scans] = await connection.execute('DESCRIBE scans');
        console.log('✅ Scans table exists with columns:', scans.map(col => col.Field).join(', '));
        
        const [nutrition] = await connection.execute('DESCRIBE nutrition_facts');
        console.log('✅ Nutrition_facts table exists with columns:', nutrition.map(col => col.Field).join(', '));
        
        connection.release();
        process.exit(0);
    } catch (error) {
        console.error('❌ Database Error:', error.message);
        process.exit(1);
    }
}

testConnection();
