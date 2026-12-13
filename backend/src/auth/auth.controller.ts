import {
  BadRequestException,
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  UseGuards,
  Request,
  Response,
  UseInterceptors,
  UploadedFile,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { extname, join } from 'path';
import { existsSync, mkdirSync } from 'fs';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt.guard';
import {
  clearAdminCookie,
  clearSessionCookies,
  readCookie,
  REFRESH_COOKIE,
  setAdminCookie,
  setSessionCookies,
} from './auth-cookies';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import {
  AdminLoginDto,
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  ResetPasswordDto,
} from './dto/login.dto';

const avatarDir =
  process.env.UPLOAD_AVATAR_DIR || join(process.cwd(), 'uploads', 'avatars');
if (!existsSync(avatarDir)) {
  mkdirSync(avatarDir, { recursive: true });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(@Body() body: any) {
    return this.authService.register(body);
  }

  @Post('register/organisation')
  async registerOrganisation(@Body() body: any) {
    return this.authService.registerOrganisation(body);
  }

  @Post('register/invitation')
  async validateInvitation(@Body() body: any) {
    return this.authService.validateInvitation(body.token, body);
  }

  @Get('invitation/:token/verify')
  async verifyInvitation(@Param('token') token: string) {
    return this.authService.verifyInvitation(token);
  }

  @Post('invitation/:token/accept')
  async acceptInvitation(@Param('token') token: string) {
    return this.authService.acceptInvitation(token);
  }

  /**
   * Connexion.
   *
   * Les jetons sont déposés dans des cookies `HttpOnly` ; la réponse ne
   * contient plus `access_token` ni `refresh_token`. Seul l'utilisateur
   * d'affichage est renvoyé.
   */
  @Post('login')
  @Throttle({ auth: { limit: 5, ttl: 60000 } })
  @UseGuards(ThrottlerGuard)
  async login(
    @Body() body: LoginDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const result = await this.authService.login(body);
    setSessionCookies(res, result.access_token, result.refresh_token);
    return { user: result.user };
  }

  @Post('admin/login')
  @Throttle({ auth: { limit: 5, ttl: 60000 } })
  @UseGuards(ThrottlerGuard)
  async loginSuperAdmin(
    @Body() body: AdminLoginDto,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const result = await this.authService.loginSuperAdmin(body);
    setAdminCookie(res, result.access_token);
    return { role: result.role };
  }

  /** Déconnexion super-admin : efface le cookie, sans révéler d'état. */
  @Post('admin/logout')
  adminLogout(@Response({ passthrough: true }) res: ExpressResponse) {
    clearAdminCookie(res);
    return { message: 'Déconnexion réussie' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(@Request() req: any) {
    return this.authService.getMe(req.user.userId);
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  async updateProfile(@Request() req: any, @Body() body: { nom?: string }) {
    return this.authService.updateProfile(req.user.userId, body);
  }

  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @Request() req: any,
    @Body() body: { currentPassword: string; newPassword: string },
  ) {
    return this.authService.changePassword(req.user.userId, body);
  }

  @Post('profile/avatar')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: avatarDir,
        filename: (_req, file, cb) => {
          const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
          cb(null, `${unique}${extname(file.originalname)}`);
        },
      }),
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype.startsWith('image/')) {
          return cb(new Error('Seules les images sont acceptées'), false);
        }
        cb(null, true);
      },
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadAvatar(@Request() req: any, @UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Fichier requis');
    const photo_url = `/uploads/avatars/${file.filename}`;
    return this.authService.updateProfile(req.user.userId, { photo_url });
  }

  /**
   * Renouvellement. Le refresh token vient du cookie `HttpOnly` (par défaut)
   * ou du corps (compatibilité). La rotation est conservée côté service.
   */
  @Post('refresh')
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @UseGuards(ThrottlerGuard)
  async refresh(
    @Body() body: RefreshTokenDto,
    @Request() req: ExpressRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const token = body?.refresh_token || readCookie(req, REFRESH_COOKIE);
    if (!token) throw new UnauthorizedException('Refresh token absent');

    const result = await this.authService.refreshToken(token);
    setSessionCookies(res, result.access_token, result.refresh_token);
    return { message: 'Session renouvelée' };
  }

  /**
   * Déconnexion : révoque le refresh token côté serveur puis efface les
   * cookies. Le frontend n'a plus de jeton à supprimer.
   */
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  async logout(
    @Body() body: LogoutDto,
    @Request() req: any,
    @Response({ passthrough: true }) res: ExpressResponse,
  ) {
    const token = body?.refresh_token || readCookie(req, REFRESH_COOKIE);
    const result = await this.authService.logout(token, req.user.userId);
    clearSessionCookies(res);
    return result;
  }

  @Post('forgot-password')
  @Throttle({ auth: { limit: 3, ttl: 60000 } })
  @UseGuards(ThrottlerGuard)
  async forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.authService.requestPasswordReset(body.email);
  }

  @Post('reset-password')
  @Throttle({ auth: { limit: 5, ttl: 60000 } })
  @UseGuards(ThrottlerGuard)
  async resetPassword(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body.token, body.new_password);
  }
}
