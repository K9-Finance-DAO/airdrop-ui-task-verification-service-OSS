import http from 'http';

export class HealthCheckServer {
  constructor(port = 8080) {
    this.port = port;
    this.server = null;
    this.rateLimitThresholdMs = (parseInt(process.env.HEALTH_CHECK_RATE_LIMIT_THRESHOLD_MINUTES) || 90) * 60 * 1000;
    this.status = {
      status: 'starting',
      timestamp: new Date().toISOString(),
      uptime: 0,
      startTime: Date.now(),
      pools: {},
      database: 'unknown'
    };
    
    console.log(`[HealthCheck] Rate limit threshold configured: ${this.rateLimitThresholdMs / 60000} minutes`);
  }

  updatePoolStatus(poolName, status) {
    this.status.pools[poolName] = {
      ...status,
      lastUpdate: new Date().toISOString()
    };
  }

  updateDatabaseStatus(isHealthy) {
    this.status.database = isHealthy ? 'healthy' : 'unhealthy';
  }

  setStatus(status) {
    this.status.status = status;
  }

  start() {
    this.server = http.createServer((req, res) => {
      if (req.url === '/health' && req.method === 'GET') {
        const uptime = Math.floor((Date.now() - this.status.startTime) / 1000);
        const response = {
          ...this.status,
          timestamp: new Date().toISOString(),
          uptime: uptime,
          uptimeHuman: this.formatUptime(uptime)
        };

        // Determine overall health and collect issues
        const issues = [];
        
        if (this.status.status !== 'running') {
          issues.push(`Service status: ${this.status.status}`);
        }
        
        if (this.status.database !== 'healthy') {
          issues.push(`Database: ${this.status.database}`);
        }
        
        const unhealthyPools = Object.entries(this.status.pools)
          .filter(([_, pool]) => !pool.isRunning)
          .map(([name, _]) => name);
        
        if (unhealthyPools.length > 0) {
          issues.push(`Worker pools not running: ${unhealthyPools.join(', ')}`);
        }
        
        // Check for pools that have been rate-limited for too long
        const stuckRateLimitedPools = Object.entries(this.status.pools)
          .filter(([_, pool]) => {
            if (!pool.rateLimited || !pool.rateLimitStartTime) return false;
            const rateLimitDuration = Date.now() - new Date(pool.rateLimitStartTime).getTime();
            return rateLimitDuration > this.rateLimitThresholdMs;
          })
          .map(([name, pool]) => {
            const duration = Date.now() - new Date(pool.rateLimitStartTime).getTime();
            const hours = Math.floor(duration / (60 * 60 * 1000));
            const minutes = Math.floor((duration % (60 * 60 * 1000)) / (60 * 1000));
            return `${name} (rate limited for ${hours}h ${minutes}m)`;
          });
        
        if (stuckRateLimitedPools.length > 0) {
          issues.push(`Worker pools stuck in rate limit: ${stuckRateLimitedPools.join(', ')}`);
        }
        
        // Check for pools with consecutive errors (more than 5)
        const errorPools = Object.entries(this.status.pools)
          .filter(([_, pool]) => pool.consecutiveErrors > 5)
          .map(([name, pool]) => `${name} (${pool.consecutiveErrors} consecutive errors: ${pool.lastError})`);
        
        if (errorPools.length > 0) {
          issues.push(`Worker pools with excessive errors: ${errorPools.join(', ')}`);
        }
        
        const isHealthy = issues.length === 0;
        response.healthy = isHealthy;
        response.issues = issues;

        res.writeHead(isHealthy ? 200 : 503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response, null, 2));
        
        console.log(`[HealthCheck] Health check requested - Status: ${isHealthy ? 'HEALTHY' : 'UNHEALTHY'}`);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found\n');
      }
    });

    this.server.listen(this.port, () => {
      console.log(`[HealthCheck] Health check server listening on port ${this.port}`);
      console.log(`[HealthCheck] Health endpoint: http://localhost:${this.port}/health`);
      this.setStatus('running');
    });

    this.server.on('error', (error) => {
      console.error(`[HealthCheck] Server error:`, error);
      this.setStatus('error');
    });
  }

  stop() {
    if (this.server) {
      console.log('[HealthCheck] Stopping health check server...');
      this.server.close(() => {
        console.log('[HealthCheck] Health check server stopped');
      });
      this.setStatus('stopped');
    }
  }

  formatUptime(seconds) {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    parts.push(`${secs}s`);

    return parts.join(' ');
  }
}