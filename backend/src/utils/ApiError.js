// Throw this from anywhere; the error middleware turns it into a JSON response.
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = ApiError;
