declare global {
  namespace Express {
    interface Request {
      userId?: number
      username?: string
      userRole?: string
      sessionId?: number
    }
  }
}

export {}
