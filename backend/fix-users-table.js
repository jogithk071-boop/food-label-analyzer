const mysql = require('mysql2/promise');
(async ()=>{
  const c = await mysql.createConnection({host:'localhost',user:'root',password:'2006',database:'fake_detection_db'});
  try{
    await c.execute("ALTER TABLE users MODIFY full_name VARCHAR(100) NULL DEFAULT NULL");
    console.log('modified full_name');
    await c.execute("ALTER TABLE users MODIFY role VARCHAR(20) NULL DEFAULT 'user'");
    console.log('modified role');
    await c.execute("ALTER TABLE users MODIFY last_login TIMESTAMP NULL DEFAULT NULL");
    console.log('modified last_login');
  }catch(e){
    console.error('Alter error', e.message);
  } finally {
    await c.end();
  }
})();
