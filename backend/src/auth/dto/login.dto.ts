import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: 'Email invalide' })
  @MaxLength(254)
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Mot de passe requis' })
  @MaxLength(200)
  mot_de_passe: string;
}

export class AdminLoginDto {
  @IsEmail({}, { message: 'Email invalide' })
  @MaxLength(254)
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Mot de passe requis' })
  @MaxLength(200)
  password: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  refresh_token?: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'Email invalide' })
  @MaxLength(254)
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;

  @IsString()
  @IsNotEmpty()
  new_password: string;
}
