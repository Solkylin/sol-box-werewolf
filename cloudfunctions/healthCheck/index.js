const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

exports.main = async () => {
  return {
    ok: true,
    timestamp: Date.now(),
  };
};


